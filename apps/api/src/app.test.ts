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
    if (
      parsed.executionStatus === 'completed' ||
      parsed.executionStatus === 'cancelled' ||
      parsed.executionStatus === 'interrupted' ||
      parsed.executionStatus === 'engine_error'
    ) {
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
    expect(targets.body.targets).toHaveLength(24);
    expect(targets.body.targets.map((t: { id: string }) => t.id)).toEqual([
      'healthy-demo',
      'faulty-demo',
      'a11y-healthy-demo',
      'a11y-faulty-demo',
      'a11y-ambiguous-demo',
      'a11y-mixed-demo',
      'a11y-iframes-demo',
      'responsive-healthy-demo',
      'responsive-faulty-demo',
      'responsive-meta-demo',
      'responsive-ambiguous-demo',
      'responsive-mixed-demo',
      'xb-healthy-demo',
      'xb-js-fault-demo',
      'xb-resource-fault-demo',
      'xb-legit-diff-demo',
      'xb-mixed-demo',
      'perf-healthy-demo',
      'perf-heavy-demo',
      'perf-delayed-demo',
      'perf-blocking-demo',
      'perf-cls-demo',
      'perf-mixed-demo',
      'perf-policy-blocked-demo',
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

  it('runs a multi-page fixture crawl, serves child page/link APIs, rejects unsafe crawl URLs, cancels cleanly, and recovers interrupted runs', async () => {
    const crawlDir = join(tempDataDir, 'crawl-api-flow');
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: crawlDir,
    });
    const { app, repository, runService } = createApiApp(config);

    // 1. Unsafe external crawl targets & missing authorization rejected synchronously.
    await request(app)
      .post('/api/runs')
      .send({ mode: 'crawl', url: 'https://safe.example.com/', authorized: false })
      .expect(400);
    const badCrawl = await request(app)
      .post('/api/runs')
      .send({ mode: 'crawl', url: 'http://127.0.0.1:4174/multipage/', authorized: true })
      .expect(400);
    expect(badCrawl.body.error.code).toBe('URL_POLICY_REJECTED');

    // 2. Startup recovery marks stale `running` records as `interrupted`.
    const staleId = '550e8400-e29b-41d4-a716-446655440077';
    await mkdir(join(crawlDir, 'runs'), { recursive: true });
    await writeFile(
      join(crawlDir, 'runs', `${staleId}.json`),
      JSON.stringify({
        id: staleId,
        scanKind: 'site_crawl',
        sourceType: 'demo_fixture',
        targetName: 'Crashed Crawl',
        targetUrl: 'http://127.0.0.1:4174/multipage/',
        isControlledFixture: true,
        executionStatus: 'running',
        siteOutcome: null,
        currentStep: 'Inspecting page 2/10',
        createdAt: '2026-12-29T10:00:00.000Z',
        startedAt: '2026-12-29T10:00:01.000Z',
        completedAt: null,
        totalDurationMs: null,
        page: {
          requestedUrl: 'http://127.0.0.1:4174/multipage/',
          finalUrl: null,
          navigationSucceeded: false,
          httpStatus: null,
          pageTitle: null,
          loadDurationMs: null,
          observationDurationMs: 0,
          redirectCount: 0,
        },
        findings: [],
        findingCount: 0,
        severityCounts: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
        artifacts: [],
        engineError: null,
      }),
      'utf8',
    );
    const recoveredCount = await runService.recoverInterruptedRuns();
    expect(recoveredCount).toBe(1);
    const recovered = await repository.getRun(staleId);
    expect(recovered?.executionStatus).toBe('interrupted');
    expect(recovered?.terminationReason).toBe('interrupted');
    expect(recovered?.siteOutcome).toBeNull();

    // 3. Controlled multi-page fixture crawl end-to-end.
    const started = await request(app)
      .post('/api/runs')
      .send({
        mode: 'crawl',
        fixtureId: 'multipage-demo',
        config: {
          preset: 'standard',
          maxPages: 25,
          maxDepth: 2,
          checkBrokenLinks: true,
          captureScreenshots: true,
        },
      })
      .expect(202);
    expect(started.body.scanKind).toBe('site_crawl');

    const completed = await pollUntilTerminal(app, started.body.id);
    expect(completed.executionStatus).toBe('completed');
    expect(completed.siteOutcome).toBe('issues_found');
    expect(completed.terminationReason).toBe('depth_limit_reached');
    expect(completed.linkSummary?.uniqueBrokenDestinations).toBe(3);
    expect(completed.linkSummary?.brokenLinkOccurrences).toBe(4);
    expect(completed.crawlPages.length).toBeGreaterThanOrEqual(5);

    // Fetch child page record + screenshot artifact + filtered broken links.
    const firstPage = completed.crawlPages[0]!;
    const pageDetail = await request(app)
      .get(`/api/runs/${completed.id}/pages/${firstPage.pageId}`)
      .expect(200);
    expect(pageDetail.body.requestedUrl).toContain('/multipage/');
    if (firstPage.screenshotArtifactId) {
      await request(app)
        .get(`/api/runs/${completed.id}/artifacts/${firstPage.screenshotArtifactId}`)
        .expect(200);
    }

    const brokenLinks = await request(app)
      .get(`/api/runs/${completed.id}/links?status=broken`)
      .expect(200);
    expect(brokenLinks.body.groups).toHaveLength(3);

    // Fetch grouped findings endpoint & verify path-traversal guard
    const groupsRes = await request(app).get(`/api/runs/${completed.id}/groups`).expect(200);
    expect(groupsRes.body.counts.detectedIssueGroups).toBeGreaterThanOrEqual(4);
    expect(groupsRes.body.groups.length).toBeGreaterThanOrEqual(4);
    await request(app).get('/api/runs/..%2Fsecret/groups').expect(400);

    // Reject invalid excludedPaths containing traversal or missing leading slash
    await request(app)
      .post('/api/runs')
      .send({
        mode: 'crawl',
        fixtureId: 'multipage-demo',
        config: {
          preset: 'quick',
          maxPages: 5,
          maxDepth: 1,
          checkBrokenLinks: false,
          captureScreenshots: false,
          excludedPaths: ['../admin'],
        },
      })
      .expect(400);

    // Path traversal guard on child page endpoint.
    await request(app).get(`/api/runs/${completed.id}/pages/..%2Fsecret`).expect(400);

    // Cancel non-active run returns 409.
    await request(app).post(`/api/runs/${completed.id}/cancel`).expect(409);

    // 4. Cancel an active crawl mid-flight.
    const activeCrawl = await request(app)
      .post('/api/runs')
      .send({
        mode: 'crawl',
        fixtureId: 'multipage-demo',
        config: {
          preset: 'standard',
          maxPages: 25,
          maxDepth: 2,
          checkBrokenLinks: true,
          captureScreenshots: false,
        },
      })
      .expect(202);
    await request(app).post(`/api/runs/${activeCrawl.body.id}/cancel`).expect(202);
    const cancelledDone = await pollUntilTerminal(app, activeCrawl.body.id);
    expect(cancelledDone.executionStatus).toBe('cancelled');
    expect(cancelledDone.terminationReason).toBe('cancelled');
    await runService.waitForIdle();
  });

  it('runs Phase 3A accessibility demo & crawl fixtures, serves filtered report and element crop PNG artifacts', async () => {
    const a11yDir = join(tempDataDir, 'a11y-api-flow');
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: a11yDir,
    });
    const { app, runService } = createApiApp(config);

    // 1. Single-page faulty accessibility fixture with element screenshots
    const startFaulty = await request(app)
      .post('/api/runs')
      .send({
        mode: 'demo',
        targetId: 'a11y-faulty-demo',
        accessibility: {
          enabled: true,
          profile: 'wcag22aa',
          captureElementScreenshots: true,
        },
      })
      .expect(202);
    const faultyDone = await pollUntilTerminal(app, startFaulty.body.id);
    expect(faultyDone.executionStatus).toBe('completed');
    expect(faultyDone.accessibilitySummary?.uniqueViolationRuleGroups).toBe(7);
    expect(faultyDone.moduleResults).toHaveLength(1);

    const fullReport = await request(app)
      .get(`/api/runs/${faultyDone.id}/accessibility`)
      .expect(200);
    expect(fullReport.body.groups).toHaveLength(7);

    const filteredReport = await request(app)
      .get(`/api/runs/${faultyDone.id}/accessibility?ruleId=color-contrast`)
      .expect(200);
    expect(filteredReport.body.groups).toHaveLength(1);
    expect(filteredReport.body.groups[0].ruleId).toBe('color-contrast');

    // Fetch element crop PNG artifact with nosniff header
    const cropUrl = (
      fullReport.body.groups as Array<{
        elements: Array<{ elementScreenshotUrl: string | null }>;
      }>
    )
      .flatMap((g) => g.elements)
      .map((el) => el.elementScreenshotUrl)
      .find((u): u is string => Boolean(u));
    expect(cropUrl).toBeTruthy();
    const cropRes = await request(app)
      .get(cropUrl!)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(cropRes.headers['content-type']).toBe('image/png');
    expect(cropRes.headers['x-content-type-options']).toBe('nosniff');
    expect((cropRes.body as Buffer).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

    // Path traversal guard on accessibility endpoint
    await request(app).get('/api/runs/..%2Fsecret/accessibility').expect(400);

    // 2. Multi-page accessibility fixture crawl (Fixture C)
    const startCrawl = await request(app)
      .post('/api/runs')
      .send({
        mode: 'crawl',
        fixtureId: 'a11y-multipage-demo',
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: false,
          captureScreenshots: true,
        },
        accessibility: {
          enabled: true,
          profile: 'wcag22aa',
          captureElementScreenshots: true,
        },
      })
      .expect(202);
    const crawlDone = await pollUntilTerminal(app, startCrawl.body.id);
    expect(crawlDone.executionStatus).toBe('completed');
    expect(crawlDone.accessibilitySummary?.pagesAnalyzed).toBe(3);

    const crawlA11y = await request(app).get(`/api/runs/${crawlDone.id}/accessibility`).expect(200);
    const sharedLink = (
      crawlA11y.body.groups as Array<{ ruleId: string; affectedPageCount: number }>
    ).find((g) => g.ruleId === 'link-name');
    expect(sharedLink?.affectedPageCount).toBe(3);

    await runService.waitForIdle();
  });

  it('runs Phase 3B.1 responsive demo & crawl fixtures, serves filtered report and viewport PNG artifacts', async () => {
    const respDir = join(tempDataDir, 'resp-api-flow');
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: respDir,
    });
    const { app, runService } = createApiApp(config);

    // 1. Single-page faulty responsive fixture
    const startFaulty = await request(app)
      .post('/api/runs')
      .send({
        mode: 'demo',
        targetId: 'responsive-faulty-demo',
        responsive: {
          enabled: true,
          profiles: ['desktop', 'tablet', 'mobile'],
          captureScreenshots: true,
        },
      })
      .expect(202);
    const done = await pollUntilTerminal(app, startFaulty.body.id);
    expect(done.executionStatus).toBe('completed');
    expect(done.overallOutcome).toBe('issues_found');
    expect(done.responsiveSummary?.completedCombinations).toBe(3);

    const full = await request(app).get(`/api/runs/${done.id}/responsive`).expect(200);
    expect(full.body.groups.length).toBeGreaterThanOrEqual(2);

    const filtered = await request(app)
      .get(`/api/runs/${done.id}/responsive?checkId=horizontal_overflow&viewport=mobile`)
      .expect(200);
    expect(filtered.body.groups.length).toBeGreaterThanOrEqual(1);

    const mobileShotUrl = (
      full.body.cells as Array<{ profile: { id: string }; screenshotUrl: string | null }>
    ).find((c) => c.profile.id === 'mobile')?.screenshotUrl;
    expect(mobileShotUrl).toBeTruthy();
    const shotRes = await request(app)
      .get(mobileShotUrl!)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(shotRes.headers['content-type']).toBe('image/png');
    expect(shotRes.headers['x-content-type-options']).toBe('nosniff');
    expect((shotRes.body as Buffer).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

    // Path traversal guard
    await request(app).get('/api/runs/..%2Fsecret/responsive').expect(400);

    // 2. Multi-page responsive fixture crawl (Fixture E)
    const startCrawl = await request(app)
      .post('/api/runs')
      .send({
        mode: 'crawl',
        fixtureId: 'responsive-multipage-demo',
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: false,
          captureScreenshots: true,
        },
        responsive: {
          enabled: true,
          profiles: ['desktop', 'mobile'],
          captureScreenshots: true,
        },
      })
      .expect(202);
    const crawlDone = await pollUntilTerminal(app, startCrawl.body.id);
    expect(crawlDone.executionStatus).toBe('completed');
    expect(crawlDone.responsiveSummary?.completedCombinations).toBe(6);

    await runService.waitForIdle();
  });

  it('serves /api/browsers, runs Phase 3B.2 cross-browser demo & crawl fixtures, and serves PNG artifacts', async () => {
    const xbDir = join(tempDataDir, 'xb-api-flow');
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: xbDir,
    });
    const { app, runService } = createApiApp(config);

    // 1. Browser availability endpoint
    const browsersRes = await request(app).get('/api/browsers').expect(200);
    expect(browsersRes.body.browsers).toHaveLength(3);
    expect(browsersRes.body.browsers.map((b: { engine: string }) => b.engine)).toEqual([
      'chromium',
      'firefox',
      'webkit',
    ]);

    // 2. Single-page Firefox JS fault fixture
    const startJsFault = await request(app)
      .post('/api/runs')
      .send({
        mode: 'demo',
        targetId: 'xb-js-fault-demo',
        crossBrowser: {
          enabled: true,
          engines: ['chromium', 'firefox', 'webkit'],
          captureScreenshots: true,
        },
      })
      .expect(202);
    const done = await pollUntilTerminal(app, startJsFault.body.id);
    expect(done.executionStatus).toBe('completed');
    expect(done.overallOutcome).toBe('issues_found');
    expect(done.crossBrowserSummary?.completedCombinations).toBe(3);

    const full = await request(app).get(`/api/runs/${done.id}/cross-browser`).expect(200);
    const ffGroup = (
      full.body.groups as Array<{ checkId: string; affectedEngines: string[] }>
    ).find((g) => g.checkId === 'js_exception');
    expect(ffGroup?.affectedEngines).toEqual(['firefox']);

    const ffShotUrl = (
      full.body.cells as Array<{ engine: string; screenshotUrl: string | null }>
    ).find((c) => c.engine === 'firefox')?.screenshotUrl;
    expect(ffShotUrl).toBeTruthy();
    const shotRes = await request(app)
      .get(ffShotUrl!)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(shotRes.headers['content-type']).toBe('image/png');
    expect((shotRes.body as Buffer).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);

    // Path traversal guard
    await request(app).get('/api/runs/..%2Fsecret/cross-browser').expect(400);

    // 3. Multi-page cross-browser fixture crawl (Fixture F)
    const startCrawl = await request(app)
      .post('/api/runs')
      .send({
        mode: 'crawl',
        fixtureId: 'xb-multipage-demo',
        config: {
          preset: 'quick',
          maxPages: 10,
          maxDepth: 2,
          checkBrokenLinks: false,
          captureScreenshots: true,
        },
        crossBrowser: {
          enabled: true,
          engines: ['chromium', 'firefox', 'webkit'],
          captureScreenshots: true,
        },
      })
      .expect(202);
    const crawlDone = await pollUntilTerminal(app, startCrawl.body.id);
    expect(crawlDone.executionStatus).toBe('completed');
    expect(crawlDone.crossBrowserSummary?.fullyAnalyzedPages).toBe(5);
    expect(crawlDone.crossBrowserSummary?.reusedChromiumCount).toBe(5);

    const crawlXb = await request(app).get(`/api/runs/${crawlDone.id}/cross-browser`).expect(200);
    const sharedFf = (
      crawlXb.body.groups as Array<{
        checkId: string;
        affectedEngines: string[];
        affectedPageCount: number;
      }>
    ).find((g) => g.checkId === 'js_exception');
    expect(sharedFf?.affectedEngines).toEqual(['firefox']);
    expect(sharedFf?.affectedPageCount).toBe(2);

    const wk404 = (
      crawlXb.body.groups as Array<{
        checkId: string;
        affectedEngines: string[];
        affectedPageCount: number;
      }>
    ).find((g) => g.checkId === 'resource_failure');
    expect(wk404?.affectedEngines).toEqual(['webkit']);
    expect(wk404?.affectedPageCount).toBe(1);

    await runService.waitForIdle();
  }, 60_000);

  it('serves /api/performance/status, runs Phase 3C lightweight & detailed audits, persists and filters results', async () => {
    const perfDir = join(tempDataDir, 'perf-api-flow');
    const config = loadApiConfig({
      demoSiteOrigin: demoSite.origin,
      dataDir: perfDir,
    });
    const { app, runService } = createApiApp(config);

    // 1. Lighthouse availability probe
    const statusRes = await request(app).get('/api/performance/status').expect(200);
    expect(statusRes.body.available).toBe(true);
    expect(statusRes.body.lighthouseVersion).toBe('13.9.1');

    // 2. Lightweight Fixture B (/perf/heavy)
    const startLw = await request(app)
      .post('/api/runs')
      .send({
        mode: 'demo',
        targetId: 'perf-heavy-demo',
        performance: {
          enabled: true,
          mode: 'lightweight',
          profiles: ['desktop'],
          repeats: 1,
          captureEvidence: false,
        },
      })
      .expect(202);
    const lwDone = await pollUntilTerminal(app, startLw.body.id);
    expect(lwDone.executionStatus).toBe('completed');
    expect(lwDone.performanceSummary?.mode).toBe('lightweight');
    expect(lwDone.performanceSummary?.singlePageScore).toBeNull();
    expect(lwDone.performanceSummary?.primaryNavigationsReused).toBe(1);
    expect(lwDone.performanceSummary?.additionalAuditNavigations).toBe(0);

    const lwPayload = await request(app).get(`/api/runs/${lwDone.id}/performance`).expect(200);
    expect(lwPayload.body.cells).toHaveLength(1);
    expect(lwPayload.body.cells[0].resourceBreakdown.image.transferBytes).toBeGreaterThan(
      200 * 1024,
    );

    const filteredImages = await request(app)
      .get(`/api/runs/${lwDone.id}/performance?category=images`)
      .expect(200);
    expect(filteredImages.body.groups.length).toBeGreaterThanOrEqual(1);

    // Path traversal guard
    await request(app).get('/api/runs/..%2Fsecret/performance').expect(400);

    // 3. Detailed guarded Lighthouse desktop audit on Fixture A (/perf/healthy)
    const startDet = await request(app)
      .post('/api/runs')
      .send({
        mode: 'demo',
        targetId: 'perf-healthy-demo',
        performance: {
          enabled: true,
          mode: 'detailed',
          profiles: ['desktop'],
          repeats: 1,
          captureEvidence: true,
        },
      })
      .expect(202);
    const detDone = await pollUntilTerminal(app, startDet.body.id);
    expect(detDone.executionStatus).toBe('completed');
    expect(detDone.performanceSummary?.lighthouseVersion).toBe('13.9.1');
    expect(detDone.performanceSummary?.singlePageScore).not.toBeNull();

    // Verify RunRecord reopens from history cleanly
    const reopened = await request(app).get(`/api/runs/${detDone.id}`).expect(200);
    expect(reopened.body.performanceSummary?.singlePageScore).toBe(
      detDone.performanceSummary?.singlePageScore,
    );
    await runService.waitForIdle();
  }, 60_000);
});
