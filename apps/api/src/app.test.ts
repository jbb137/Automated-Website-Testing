import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import { DEFAULT_EXTERNAL_SCAN_LIMITS, RunRecordSchema } from '@sitelens/shared';
import { createApiApp } from './app.js';
import { loadApiConfig } from './config.js';
import { RunService } from './services/run-service.js';
import { JsonRunRepository } from './storage/json-store.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function pollUntilTerminal(app: ReturnType<typeof createApiApp>['app'], runId: string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const res = await request(app).get(`/api/runs/${runId}`).expect(200);
    const parsed = RunRecordSchema.parse(res.body);
    if (parsed.executionStatus === 'completed' || parsed.executionStatus === 'engine_error') {
      return parsed;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for run ${runId} to reach terminal status.`);
}

describe('@sitelens/api integration', () => {
  let demoSite: DemoSiteServerHandle;
  let tempDataDir: string;

  beforeAll(async () => {
    demoSite = await startDemoSiteServer({ port: 0 });
    tempDataDir = await mkdtemp(join(tmpdir(), 'sitelens-api-test-'));
  });

  afterAll(async () => {
    await demoSite.close();
    await rm(tempDataDir, { recursive: true, force: true });
  });

  it('reports live health status and authorized demo targets', async () => {
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: tempDataDir,
    });
    const { app } = createApiApp(config);

    const health = await request(app).get('/api/health').expect(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.demoSiteAvailable).toBe(true);
    expect(health.body.activeRunId).toBeNull();

    const targets = await request(app).get('/api/targets').expect(200);
    expect(targets.body.targets).toHaveLength(2);
    expect(targets.body.targets.map((t: { id: string }) => t.id)).toEqual([
      'healthy-demo',
      'faulty-demo',
    ]);
  });

  it('rejects arbitrary URLs, invalid JSON, and path-traversal IDs safely', async () => {
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: tempDataDir,
    });
    const { app } = createApiApp(config);

    const badTarget = await request(app)
      .post('/api/runs')
      .send({ targetId: 'https://example.com' })
      .expect(400);
    expect(badTarget.body.error.code).toBe('VALIDATION_ERROR');

    const extraField = await request(app)
      .post('/api/runs')
      .send({ targetId: 'healthy-demo', url: 'http://127.0.0.1:4174/healthy' })
      .expect(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');

    const badJson = await request(app)
      .post('/api/runs')
      .set('Content-Type', 'application/json')
      .send('{broken json')
      .expect(400);
    expect(badJson.body.error.code).toBe('INVALID_JSON');

    await request(app).get('/api/runs/..%2F..%2Fpackage.json').expect(400);
    await request(app)
      .get('/api/runs/550e8400-e29b-41d4-a716-446655440000/artifacts/..%2Fsecret.png')
      .expect(400);
  });

  it('executes healthy and faulty demo scans end-to-end, serves real PNGs, and persists history', async () => {
    const runDir = join(tempDataDir, 'full-flow');
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: runDir,
    });
    const { app, runService } = createApiApp(config);

    const startHealthy = await request(app)
      .post('/api/runs')
      .send({ targetId: 'healthy-demo' })
      .expect(202);
    const healthyDone = await pollUntilTerminal(app, startHealthy.body.id);
    expect(healthyDone.executionStatus, JSON.stringify(healthyDone.engineError)).toBe('completed');
    expect(healthyDone.siteOutcome).toBe('passed');
    expect(healthyDone.findingCount).toBe(0);
    expect(healthyDone.artifacts).toHaveLength(1);

    const pngRes = await request(app)
      .get(healthyDone.artifacts[0]!.url)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pngRes.headers['content-type']).toBe('image/png');
    expect(pngRes.headers['x-content-type-options']).toBe('nosniff');
    expect((pngRes.body as Buffer).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

    const startFaulty = await request(app)
      .post('/api/runs')
      .send({ targetId: 'faulty-demo' })
      .expect(202);
    const faultyDone = await pollUntilTerminal(app, startFaulty.body.id);
    expect(faultyDone.executionStatus, JSON.stringify(faultyDone.engineError)).toBe('completed');
    expect(faultyDone.siteOutcome).toBe('issues_found');
    expect(faultyDone.findingCount).toBe(3);

    await runService.waitForIdle();

    // Verify persistence survives a fresh repository instance.
    const reloadedRepo = new JsonRunRepository(runDir);
    const history = await reloadedRepo.listRuns();
    expect(history).toHaveLength(2);
    expect(history.map((r) => r.targetId)).toContain('healthy-demo');
    expect(history.map((r) => r.targetId)).toContain('faulty-demo');
  });

  it('prevents duplicate concurrent execution with HTTP 409 Conflict', async () => {
    const lockDir = join(tempDataDir, 'lock-test');
    let releaseScan!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseScan = resolve;
    });

    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: lockDir,
    });
    const { app, runService } = createApiApp(config, {
      scanExecutor: async (input) => {
        await gate;
        const now = new Date().toISOString();
        return {
          runId: input.runId ?? '550e8400-e29b-41d4-a716-446655440000',
          executionStatus: 'engine_error',
          siteOutcome: null,
          inspectionCoverage: 'unusable',
          coverageSummary: 'Simulated engine error for conflict check.',
          renderSignals: null,
          startedAt: now,
          completedAt: now,
          totalDurationMs: 10,
          page: {
            requestedUrl: input.targetUrl,
            finalUrl: null,
            navigationSucceeded: false,
            httpStatus: null,
            pageTitle: null,
            loadDurationMs: null,
            observationDurationMs: 0,
            redirectCount: 0,
          },
          redirectChain: [],
          scanLimits: {
            ...DEFAULT_EXTERNAL_SCAN_LIMITS,
            allowedMethods: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedMethods],
            allowedPorts: [...DEFAULT_EXTERNAL_SCAN_LIMITS.allowedPorts],
          },
          limitations: [],
          findings: [],
          classificationCounts: {
            detectedIssues: 0,
            potentialIssues: 0,
            scanLimitations: 0,
            informational: 0,
          },
          screenshot: null,
          engineError: {
            code: 'TEST_ENGINE_FAILURE',
            message: 'Simulated failure for conflict check',
            timestamp: now,
          },
        };
      },
    });

    const first = await request(app)
      .post('/api/runs')
      .send({ targetId: 'healthy-demo' })
      .expect(202);
    const duplicate = await request(app)
      .post('/api/runs')
      .send({ targetId: 'faulty-demo' })
      .expect(409);

    expect(duplicate.body.error.code).toBe('SCAN_IN_PROGRESS');
    expect(duplicate.body.error.details.activeRunId).toBe(first.body.id);

    releaseScan();
    await runService.waitForIdle();

    const finished = await request(app).get(`/api/runs/${first.body.id}`).expect(200);
    expect(finished.body.executionStatus).toBe('engine_error');
    expect(finished.body.siteOutcome).toBeNull();
  });

  it('enforces authorization and strict SSRF URL policy on external website scans, redacts query secrets, and loads Phase 1 records', async () => {
    const extDir = join(tempDataDir, 'external-policy');
    const repository = new JsonRunRepository(extDir);
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: extDir,
    });

    const runService = new RunService({
      repository,
      demoSiteOrigin: config.demoSiteOrigin,
      navigationTimeoutMs: config.navigationTimeoutMs,
      screenshotTimeoutMs: config.screenshotTimeoutMs,
      runTimeoutMs: config.runTimeoutMs,
      externalScanEnabled: true,
      externalScanLimits: config.externalScanLimits,
      lookupFn: async (hostname) => {
        if (hostname === 'safe.example.com') {
          return [{ address: '93.184.216.34', family: 4 }];
        }
        return [{ address: '127.0.0.1', family: 4 }];
      },
      scanExecutor: async (input) => {
        const now = new Date().toISOString();
        expect(input.urlPolicy).toBe('strict_public');
        return {
          runId: input.runId ?? '550e8400-e29b-41d4-a716-446655440050',
          executionStatus: 'completed',
          siteOutcome: 'passed',
          inspectionCoverage: 'full',
          coverageSummary: 'All executed checks completed.',
          renderSignals: {
            textLength: 200,
            visibleElementCount: 10,
            hasBodyContent: true,
            suspectedChallengeSignals: [],
            screenshotAssessment: 'rendered',
          },
          startedAt: now,
          completedAt: now,
          totalDurationMs: 50,
          page: {
            requestedUrl: 'https://safe.example.com/?token=[REDACTED]',
            finalUrl: 'https://safe.example.com/?token=[REDACTED]',
            navigationSucceeded: true,
            httpStatus: 200,
            pageTitle: 'Safe Example',
            loadDurationMs: 25,
            observationDurationMs: 15,
            redirectCount: 0,
          },
          redirectChain: [],
          scanLimits: config.externalScanLimits,
          limitations: [],
          findings: [],
          classificationCounts: {
            detectedIssues: 0,
            potentialIssues: 0,
            scanLimitations: 0,
            informational: 0,
          },
          screenshot: null,
          engineError: null,
        };
      },
    });

    const { app } = createApiApp(config, { repository, runService });

    // Missing authorization checkbox
    await request(app)
      .post('/api/runs')
      .send({ mode: 'url', url: 'https://safe.example.com/', authorized: false })
      .expect(400);

    // Unsafe targets rejected synchronously with URL_POLICY_REJECTED
    for (const unsafeUrl of [
      'http://127.0.0.1:4174/healthy',
      'http://169.254.169.254/latest/meta-data/',
      'file:///etc/passwd',
      'https://user:pass@safe.example.com/',
      'https://safe.example.com:8443/',
      'https://rebind-local.example.com/',
    ]) {
      const rejected = await request(app)
        .post('/api/runs')
        .send({ mode: 'url', url: unsafeUrl, authorized: true })
        .expect(400);
      expect(rejected.body.error.code, `expected rejection for ${unsafeUrl}`).toBe(
        'URL_POLICY_REJECTED',
      );
    }

    // Valid authorized external URL accepted and redacted in persisted record
    const accepted = await request(app)
      .post('/api/runs')
      .send({
        mode: 'url',
        url: 'https://safe.example.com/?token=supersecret123',
        authorized: true,
      })
      .expect(202);
    expect(accepted.body.sourceType).toBe('custom_url');
    expect(accepted.body.isControlledFixture).toBe(false);
    expect(accepted.body.authorizationConfirmed).toBe(true);
    expect(accepted.body.targetUrl).toBe('https://safe.example.com/?token=[REDACTED]');
    await runService.waitForIdle();

    // Backward compatibility with legacy Phase 1 JSON lacking Phase 2A fields
    const legacyId = '550e8400-e29b-41d4-a716-446655440099';
    await mkdir(join(extDir, 'runs'), { recursive: true });
    await writeFile(
      join(extDir, 'runs', `${legacyId}.json`),
      JSON.stringify({
        id: legacyId,
        targetId: 'healthy-demo',
        targetName: 'Healthy Storefront Demo',
        targetUrl: 'http://127.0.0.1:4174/healthy',
        isControlledFixture: true,
        executionStatus: 'completed',
        siteOutcome: 'passed',
        currentStep: 'Scan completed',
        createdAt: '2026-12-27T12:00:00.000Z',
        startedAt: '2026-12-27T12:00:00.100Z',
        completedAt: '2026-12-27T12:00:00.400Z',
        totalDurationMs: 300,
        page: {
          requestedUrl: 'http://127.0.0.1:4174/healthy',
          finalUrl: 'http://127.0.0.1:4174/healthy',
          navigationSucceeded: true,
          httpStatus: 200,
          pageTitle: 'Northwind Books — Healthy Demo',
          loadDurationMs: 40,
        },
        findings: [],
        findingCount: 0,
        severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
        artifacts: [],
        engineError: null,
      }),
      'utf8',
    );

    const history = await request(app).get('/api/runs').expect(200);
    expect(history.body.runs.map((r: { id: string }) => r.id)).toContain(legacyId);
  });
});
