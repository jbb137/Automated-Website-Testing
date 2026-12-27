import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import { RunRecordSchema } from '@sitelens/shared';
import { createApiApp } from './app.js';
import { loadApiConfig } from './config.js';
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
          },
          findings: [],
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
});
