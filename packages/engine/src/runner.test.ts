import { createServer, type Server } from 'node:http';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import { runWebsiteScan } from './index.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function startResetFixtureServer(): Promise<{ origin: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    if (req.url === '/transport-fail') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><title>Transport Failure Fixture</title><script src="/drop-socket.js"></script>',
      );
      return;
    }
    if (req.url === '/drop-socket.js') {
      res.socket?.destroy();
      return;
    }
    res.writeHead(204);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to start reset fixture server');
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('@sitelens/engine (real Chromium)', () => {
  let demoSite: DemoSiteServerHandle;
  let resetFixture: { origin: string; close: () => Promise<void> };

  beforeAll(async () => {
    demoSite = await startDemoSiteServer({ port: 0 });
    resetFixture = await startResetFixtureServer();
  });

  afterAll(async () => {
    await demoSite.close();
    await resetFixture.close();
  });

  it('passes cleanly on the healthy demonstration page and captures a real PNG', async () => {
    const result = await runWebsiteScan({ targetUrl: `${demoSite.origin}/healthy` });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('passed');
    expect(result.engineError).toBeNull();
    expect(result.page.navigationSucceeded).toBe(true);
    expect(result.page.httpStatus).toBe(200);
    expect(result.page.pageTitle).toBe('Northwind Books — Healthy Demo');
    expect(result.findings).toHaveLength(0);

    expect(result.screenshot).not.toBeNull();
    expect(result.screenshot?.width).toBe(1280);
    expect(result.screenshot?.height).toBe(720);
    expect(result.screenshot?.buffer.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  });

  it('detects console error, uncaught exception, and HTTP 404 without duplicate resource noise', async () => {
    const result = await runWebsiteScan({ targetUrl: `${demoSite.origin}/faulty` });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('issues_found');
    expect(result.engineError).toBeNull();
    expect(result.page.httpStatus).toBe(200);
    expect(result.page.pageTitle).toBe('Harborline Apparel — Faulty Demo');

    const categories = result.findings.map((f) => f.category).sort();
    expect(categories).toEqual(['console_error', 'http_error', 'uncaught_exception']);

    const consoleFinding = result.findings.find((f) => f.category === 'console_error');
    expect(consoleFinding?.classification).toBe('detected_issue');
    expect(consoleFinding?.severity).toBe('low');
    expect(consoleFinding?.severityReason).toBeTruthy();
    expect(consoleFinding?.description).toContain('STORE_ID');

    const pageErrorFinding = result.findings.find((f) => f.category === 'uncaught_exception');
    expect(pageErrorFinding?.classification).toBe('detected_issue');
    expect(pageErrorFinding?.severity).toBe('medium');
    expect(pageErrorFinding?.title).toContain('TypeError');

    const httpFinding = result.findings.find((f) => f.category === 'http_error');
    expect(httpFinding?.classification).toBe('detected_issue');
    expect(httpFinding?.severity).toBe('low');
    expect(httpFinding?.affectedUrl).toContain('/assets/missing-hero-banner.png');
    expect(httpFinding?.evidence.httpStatus).toBe(404);

    expect(result.screenshot).not.toBeNull();
    for (const finding of result.findings) {
      expect(finding.screenshotArtifactId).toBe(result.screenshot?.id);
    }
  });

  it('distinguishes transport-level requestfailed errors from HTTP 4xx/5xx responses', async () => {
    const result = await runWebsiteScan({ targetUrl: `${resetFixture.origin}/transport-fail` });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('issues_found');

    const transportFinding = result.findings.find((f) => f.category === 'network_failure');
    expect(transportFinding).toBeDefined();
    expect(transportFinding?.affectedUrl).toContain('/drop-socket.js');
    expect(transportFinding?.evidence.kind).toBe('transport_failure');
    expect(transportFinding?.severity).toBe('high');
  });

  it('marks unreachable navigation as inconclusive (never passed) and records critical finding', async () => {
    // Port 1 on loopback refuses connections quickly.
    const result = await runWebsiteScan({
      targetUrl: 'http://127.0.0.1:1/unreachable',
      navigationTimeoutMs: 4000,
    });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('inconclusive');
    expect(result.page.navigationSucceeded).toBe(false);
    expect(result.page.httpStatus).toBeNull();
    expect(
      result.findings.some((f) => f.category === 'navigation' && f.severity === 'critical'),
    ).toBe(true);
  });

  it('marks run inconclusive and still closes browser when screenshot capture fails', async () => {
    let closeSpy: ReturnType<typeof vi.spyOn> | null = null;
    const result = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/healthy`,
      launchBrowser: async () => {
        const browser = await chromium.launch({ headless: true });
        closeSpy = vi.spyOn(browser, 'close');
        return browser;
      },
      captureScreenshot: async () => {
        throw new Error('Simulated screenshot failure');
      },
    });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('inconclusive');
    expect(result.screenshot).toBeNull();
    expect(
      result.findings.some((f) => f.category === 'evidence_error' && f.severity === 'high'),
    ).toBe(true);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('reports engine_error (never passed) when browser launch fails', async () => {
    const result = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/healthy`,
      launchBrowser: async () => {
        throw new Error('Simulated Chromium launch crash');
      },
    });

    expect(result.executionStatus).toBe('engine_error');
    expect(result.siteOutcome).toBeNull();
    expect(result.engineError?.code).toBe('ENGINE_EXECUTION_ERROR');
    expect(result.engineError?.message).toContain('Simulated Chromium launch crash');
  });
});
