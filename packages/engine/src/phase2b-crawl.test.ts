import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDemoSiteServer, type DemoSiteServerHandle } from '@sitelens/demo-site';
import { correlateAndClassifyRun } from './correlation.js';
import { crawlWebsite } from './crawl/crawler.js';
import { evaluateLinkEligibility } from './crawl/exclusions.js';
import { parseRobotsTxt } from './crawl/robots.js';
import {
  deriveCrawlScope,
  isWithinCrawlScope,
  normalizeDiscoveredUrl,
} from './crawl/url-normalizer.js';
import { runWebsiteScan } from './runner.js';
import { CrawlBudget } from './security/crawl-budget.js';
import { startGuardProxy } from './security/guard-proxy.js';
import { guardedFetch } from './security/guarded-fetch.js';

describe('@sitelens/engine Phase 2B unit tests (normalizer, exclusions, robots, 3rd-party correlation)', () => {
  it('enforces exact origin + path prefix scope without auto-expanding www or subdomains', () => {
    const scope = deriveCrawlScope('https://example.com/docs/intro');
    expect(scope.origin).toBe('https://example.com');
    expect(scope.pathPrefix).toBe('/docs/');

    expect(isWithinCrawlScope(new URL('https://example.com/docs/guide'), scope)).toBe(true);
    expect(isWithinCrawlScope(new URL('https://example.com/docs'), scope)).toBe(true);
    expect(isWithinCrawlScope(new URL('https://example.com/blog'), scope)).toBe(false);
    expect(isWithinCrawlScope(new URL('https://www.example.com/docs/guide'), scope)).toBe(false);
    expect(isWithinCrawlScope(new URL('https://sub.example.com/docs/guide'), scope)).toBe(false);
    expect(isWithinCrawlScope(new URL('http://example.com/docs/guide'), scope)).toBe(false);
  });

  it('normalizes relative URLs against baseURI, strips fragments & default ports, and preserves trailing slashes', () => {
    const base = 'https://Example.COM:443/docs/';
    const rel = normalizeDiscoveredUrl('sub/page.html#section', base);
    expect(rel.ok).toBe(true);
    if (rel.ok) {
      expect(rel.normalizedUrl).toBe('https://example.com/docs/sub/page.html');
      expect(rel.hasQuery).toBe(false);
    }

    const withSlash = normalizeDiscoveredUrl('sub/', base);
    const noSlash = normalizeDiscoveredUrl('sub', base);
    expect(withSlash.ok && noSlash.ok).toBe(true);
    if (withSlash.ok && noSlash.ok) {
      expect(withSlash.normalizedUrl).not.toBe(noSlash.normalizedUrl);
    }

    expect(normalizeDiscoveredUrl('#only-hash', base).ok).toBe(false);
    expect(normalizeDiscoveredUrl('mailto:test@example.com', base).ok).toBe(false);
    expect(normalizeDiscoveredUrl('javascript:void(0)', base).ok).toBe(false);
    expect(normalizeDiscoveredUrl('https://user:pass@example.com/docs/', base).ok).toBe(false);
  });

  it('skips downloads, auth/state-changing routes, query strings, sensitive tokens, and robots-disallowed paths', () => {
    const scope = deriveCrawlScope('https://example.com/');
    const check = (href: string, opts: { dl?: boolean; robotsBlocked?: boolean } = {}) => {
      const normalized = normalizeDiscoveredUrl(href, 'https://example.com/');
      if (!normalized.ok) throw new Error(`Expected valid URL: ${href}`);
      return evaluateLinkEligibility({
        link: normalized,
        scope,
        hasDownloadAttribute: Boolean(opts.dl),
        isRobotsDisallowed: Boolean(opts.robotsBlocked),
      });
    };

    expect(check('/guide').action).toBe('allow');
    expect(check('/report.pdf')).toMatchObject({
      action: 'skip',
      skipReason: 'non_html_extension',
    });
    expect(check('/export', { dl: true })).toMatchObject({
      action: 'skip',
      skipReason: 'download_attribute',
    });
    expect(check('/logout')).toMatchObject({
      action: 'skip',
      skipReason: 'excluded_auth_or_action',
    });
    expect(check('/action/delete-item')).toMatchObject({
      action: 'skip',
      skipReason: 'excluded_auth_or_action',
    });
    expect(check('/search?q=hello')).toMatchObject({
      action: 'skip',
      skipReason: 'query_string_skipped',
    });
    expect(check('/verify?token=secretvalue123456')).toMatchObject({
      action: 'skip',
      skipReason: 'sensitive_url',
    });
    expect(check('/private', { robotsBlocked: true })).toMatchObject({
      action: 'skip',
      skipReason: 'robots_disallowed',
    });
    expect(check('https://other.example.com/page')).toMatchObject({
      action: 'skip',
      skipReason: 'out_of_scope',
    });
  });

  it('parses robots.txt longest-match Allow/Disallow, wildcards, and clamped Crawl-delay', () => {
    const policy = parseRobotsTxt(`
      User-agent: *
      Disallow: /private/
      Allow: /private/public-info
      Disallow: /*.tmp$
      Crawl-delay: 20
    `);

    expect(policy.isAllowed('/about')).toBe(true);
    expect(policy.isAllowed('/private/secret')).toBe(false);
    expect(policy.isAllowed('/private/public-info')).toBe(true);
    expect(policy.isAllowed('/cache/data.tmp')).toBe(false);
    expect(policy.isAllowed('/cache/data.tmp.html')).toBe(true);
    expect(policy.crawlDelayMs).toBe(5_000);
  });

  it('classifies third-party storage/recaptcha console errors conservatively without suppressing first-party defects', () => {
    const baseFinding = {
      runId: '550e8400-e29b-4141-a23e-ca5ef6e2ec8c',
      module: 'console-errors' as const,
      category: 'console_error' as const,
      classification: 'legacy_unclassified' as const,
      severity: 'medium' as const,
      groupingReason: null,
      relatedEvents: [],
      isConfirmedSiteDefect: false,
      timestamp: '2026-12-29T18:00:01.000Z',
      screenshotArtifactId: null,
    };

    const output = correlateAndClassifyRun({
      initialUrl: 'https://shop.example.com/',
      findings: [
        {
          ...baseFinding,
          id: '550e8400-e29b-4141-a23e-ca5ef6e2ec01',
          title: 'Browser console error logged',
          description: 'Access to storage is not allowed from this context.',
          affectedUrl: 'https://www.google.com/recaptcha/api2/anchor',
          evidence: {},
        },
        {
          ...baseFinding,
          id: '550e8400-e29b-4141-a23e-ca5ef6e2ec02',
          category: 'uncaught_exception',
          module: 'page-errors',
          severity: 'high',
          title: 'Uncaught JavaScript exception: TypeError',
          description: 'Cannot read properties of undefined (reading "price")',
          affectedUrl: 'https://shop.example.com/app.js',
          evidence: {},
        },
      ],
      policyEvents: [],
      renderSignals: {
        textLength: 400,
        visibleElementCount: 15,
        hasBodyContent: true,
        suspectedChallengeSignals: [],
        screenshotAssessment: 'rendered',
      },
      httpStatus: 200,
      navigationSucceeded: true,
      hasScreenshot: true,
      topLevelPolicyBlocked: false,
      requestLimitReached: false,
      byteLimitReached: false,
      restrictedOrRateLimited: false,
      isStrictPublic: true,
    });

    const thirdParty = output.findings.find((f) => f.affectedUrl.includes('google.com'));
    const firstParty = output.findings.find((f) => f.affectedUrl.includes('shop.example.com'));
    expect(thirdParty?.classification).toBe('potential_issue');
    expect(thirdParty?.evidence.thirdPartyOrigin).toBe(true);
    expect(firstParty?.classification).toBe('detected_issue');
    expect(output.classificationCounts.detectedIssues).toBe(1);
    expect(output.classificationCounts.potentialIssues).toBe(1);
  });
});

describe('@sitelens/engine Phase 2B real-Chromium crawler, redirect fix, and link-checker', () => {
  let demoSite: DemoSiteServerHandle;
  let secretServer: Server;
  let secretPort: number;
  let secretHits = 0;

  beforeAll(async () => {
    demoSite = await startDemoSiteServer({ port: 0 });
    secretServer = createServer((_req, res) => {
      secretHits += 1;
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('SECRET');
    });
    await new Promise<void>((resolve) => secretServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = secretServer.address();
    if (!addr || typeof addr === 'string') throw new Error('Secret server failed to bind');
    secretPort = addr.port;
  });

  afterAll(async () => {
    await demoSite.close();
    await new Promise<void>((resolve) => secretServer.close(() => resolve()));
  });

  it('updates window.location on depth-changing 302 redirects so relative images and links resolve accurately (Milestone 2B.1)', async () => {
    const result = await runWebsiteScan({
      targetUrl: `${demoSite.origin}/multipage/old-path`,
      urlPolicy: 'strict_public',
      allowPrivateNetworkForTest: true,
      observationWindowMs: 100,
      limits: { allowedPorts: [demoSite.port] },
    });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('passed');
    expect(result.page.finalUrl).toBe(`${demoSite.origin}/multipage/nested/deep/target.html`);
    expect(result.page.redirectCount).toBe(1);
    expect(result.classificationCounts.detectedIssues).toBe(0);
    // If window.location stayed at /multipage/old-path, badge.svg would have 404'd at /multipage/badge.svg!
    expect(result.findings.filter((f) => f.category === 'http_error')).toHaveLength(0);
  });

  it('routes guardedFetch through guard-proxy and blocks loopback destinations', async () => {
    secretHits = 0;
    const proxy = await startGuardProxy({ allowedPorts: [80, 443, secretPort] });
    const budget = new CrawlBudget({ maxRequests: 10, maxTransferBytes: 64 * 1024 });
    try {
      const blocked = await guardedFetch({
        url: `http://127.0.0.1:${secretPort}/`,
        method: 'GET',
        proxy,
        budget,
        allowedPorts: [80, 443, secretPort],
      });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.code).toBe('POLICY_BLOCKED');
      }
      expect(secretHits).toBe(0);
    } finally {
      await proxy.close();
    }
  });

  it('crawls /multipage/ fixture accurately: BFS order, <base>, redirect alias dedup, HEAD->GET fallback, grouped broken links, and 0 unsafe hits', async () => {
    await fetch(`${demoSite.origin}/multipage/__test/reset`);

    const result = await crawlWebsite({
      startUrl: `${demoSite.origin}/multipage/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: true,
      config: {
        preset: 'standard',
        maxPages: 25,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: true,
        excludedPaths: [],
      },
    });

    expect(result.executionStatus).toBe('completed');
    expect(result.siteOutcome).toBe('issues_found');
    expect(result.terminationReason).toBe('depth_limit_reached');

    // Verify excluded state-changing and query-string routes were NEVER hit.
    const statsRes = await fetch(`${demoSite.origin}/multipage/__test/stats`);
    const stats = (await statsRes.json()) as {
      unsafeActionHits: number;
      queryParamHits: number;
    };
    expect(stats.unsafeActionHits).toBe(0);
    expect(stats.queryParamHits).toBe(0);

    // Check redirect target & <base href> nested page were inspected without re-crawling redirect alias.
    const requestedUrls = result.pageSummaries.map((p) => p.requestedUrl);
    expect(requestedUrls[0]).toBe(`${demoSite.origin}/multipage/`);
    expect(requestedUrls).toContain(`${demoSite.origin}/multipage/old-path`);
    expect(requestedUrls).not.toContain(`${demoSite.origin}/multipage/nested/deep/target.html`);
    expect(requestedUrls).toContain(`${demoSite.origin}/multipage/nested/deep/sibling.html`);
    expect(requestedUrls).toContain(`${demoSite.origin}/multipage/docs/sub/page.html`);
    expect(requestedUrls).not.toContain(`${demoSite.origin}/multipage/depth-3`);

    // Check faulty subpage defects were detected alongside scan limitations.
    const faultySummary = result.pageSummaries.find((p) =>
      p.requestedUrl.endsWith('/multipage/faulty-page'),
    );
    expect(faultySummary?.detectedIssues).toBeGreaterThanOrEqual(2);

    // Check broken-link detection & grouping.
    const missing404 = result.linksPayload.groups.find((g) =>
      g.destinationUrl.endsWith('/multipage/missing-404'),
    );
    expect(missing404?.status).toBe('broken');
    expect(missing404?.reusedFromPageInspection).toBe(true);
    expect(missing404?.occurrenceCount).toBe(2);
    expect(missing404?.sourcePages).toHaveLength(2);

    const gone410 = result.linksPayload.groups.find((g) =>
      g.destinationUrl.endsWith('/multipage/gone-410'),
    );
    expect(gone410?.status).toBe('broken');

    const uncrawled404 = result.linksPayload.groups.find((g) =>
      g.destinationUrl.endsWith('/multipage/uncrawled-broken-404'),
    );
    expect(uncrawled404?.status).toBe('broken');
    expect(uncrawled404?.reusedFromPageInspection).toBe(false);
    expect(uncrawled404?.methodUsed).toBe('GET');

    const headLie405 = result.linksPayload.groups.find((g) =>
      g.destinationUrl.endsWith('/multipage/head-lie-405'),
    );
    expect(headLie405?.status).toBe('reachable');
    expect(headLie405?.methodUsed).toBe('GET');

    const headFalse404 = result.linksPayload.groups.find((g) =>
      g.destinationUrl.endsWith('/multipage/head-false-404'),
    );
    expect(headFalse404?.status).toBe('reachable');
    expect(headFalse404?.methodUsed).toBe('GET');

    const restricted403 = result.linksPayload.groups.find((g) =>
      g.destinationUrl.endsWith('/multipage/restricted-403'),
    );
    expect(restricted403?.status).toBe('access_restricted');

    expect(result.linksPayload.summary.uniqueBrokenDestinations).toBe(3);
    expect(result.linksPayload.summary.brokenLinkOccurrences).toBe(4);
    expect(result.linksPayload.outOfScopeLinks.length).toBeGreaterThanOrEqual(1);
    expect(
      result.linksPayload.skippedLinks.some((s) => s.skipReason === 'query_string_skipped'),
    ).toBe(true);
    expect(
      result.linksPayload.skippedLinks.some((s) => s.skipReason === 'excluded_auth_or_action'),
    ).toBe(true);
    expect(
      result.linksPayload.skippedLinks.some((s) => s.skipReason === 'non_html_extension'),
    ).toBe(true);
  });

  it('stops on HTTP 429 rate limiting, enforces maxPages cap, and cancels cleanly preserving partial work', async () => {
    // 1. HTTP 429 stop
    await fetch(`${demoSite.origin}/multipage/__test/reset`);
    const rateLimited = await crawlWebsite({
      startUrl: `${demoSite.origin}/multipage-ratelimit/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: false,
        excludedPaths: [],
      },
    });
    expect(rateLimited.terminationReason).toBe('rate_limited');
    expect(rateLimited.siteOutcome).toBe('inconclusive');
    const rlStats = (await (await fetch(`${demoSite.origin}/multipage/__test/stats`)).json()) as {
      rateLimitPageCHits: number;
    };
    expect(rlStats.rateLimitPageCHits).toBe(0);

    // 2. maxPages cap
    const capped = await crawlWebsite({
      startUrl: `${demoSite.origin}/multipage/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      config: {
        preset: 'quick',
        maxPages: 2,
        maxDepth: 2,
        checkBrokenLinks: false,
        captureScreenshots: false,
        excludedPaths: [],
      },
    });
    expect(capped.terminationReason).toBe('page_limit_reached');
    expect(capped.pageSummaries).toHaveLength(2);
    expect(capped.inspectionCoverage).toBe('partial');

    // 3. Cancellation after first page preserves partial work
    const controller = new AbortController();
    const cancelled = await crawlWebsite({
      startUrl: `${demoSite.origin}/multipage/`,
      urlPolicy: 'allow_demo_origin',
      isDemoFixture: true,
      respectRobotsTxt: false,
      abortSignal: controller.signal,
      config: {
        preset: 'quick',
        maxPages: 10,
        maxDepth: 2,
        checkBrokenLinks: true,
        captureScreenshots: false,
        excludedPaths: [],
      },
      onPageCompleted: () => {
        controller.abort();
      },
    });
    expect(cancelled.executionStatus).toBe('cancelled');
    expect(cancelled.terminationReason).toBe('cancelled');
    expect(cancelled.siteOutcome).toBe('inconclusive');
    expect(cancelled.pageSummaries.length).toBeGreaterThanOrEqual(1);
  });
});
