import { createReadStream } from 'node:fs';
import { Router } from 'express';
import { CreateRunRequestSchema, UuidSchema, type RunListResponse } from '@sitelens/shared';
import { HttpError } from '../middleware/error-handler.js';
import type { RunService } from '../services/run-service.js';

function parseUuidParam(raw: string | string[] | undefined, name: string): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = UuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, 'INVALID_ID', `Parameter "${name}" must be a valid UUID.`);
  }
  return parsed.data;
}

export function createRunsRouter(runService: RunService): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const runs = await runService.listRuns();
    const payload: RunListResponse = { runs };
    res.status(200).json(payload);
  });

  router.post('/', async (req, res) => {
    const parsed = CreateRunRequestSchema.parse(req.body);
    if ('mode' in parsed && parsed.mode === 'url') {
      const run = await runService.startExternalUrlRun(
        parsed.url,
        parsed.authorized,
        parsed.accessibility,
        parsed.responsive,
        parsed.scanPlan,
        parsed.crossBrowser,
        parsed.performance,
      );
      res.status(202).json(run);
      return;
    }
    if ('mode' in parsed && parsed.mode === 'crawl') {
      if ('fixtureId' in parsed) {
        const run = await runService.startCrawlFixtureRun(
          parsed.fixtureId,
          parsed.config,
          parsed.accessibility,
          parsed.responsive,
          parsed.scanPlan,
          parsed.crossBrowser,
          parsed.performance,
        );
        res.status(202).json(run);
        return;
      }
      const run = await runService.startExternalCrawlRun(
        parsed.url,
        parsed.authorized,
        parsed.config,
        parsed.accessibility,
        parsed.responsive,
        parsed.scanPlan,
        parsed.crossBrowser,
        parsed.performance,
      );
      res.status(202).json(run);
      return;
    }
    const accessibility = 'accessibility' in parsed ? parsed.accessibility : undefined;
    const responsive = 'responsive' in parsed ? parsed.responsive : undefined;
    const scanPlan = 'scanPlan' in parsed ? parsed.scanPlan : undefined;
    const crossBrowser = 'crossBrowser' in parsed ? parsed.crossBrowser : undefined;
    const performance = 'performance' in parsed ? parsed.performance : undefined;
    const run = await runService.startDemoRun(
      parsed.targetId,
      accessibility,
      responsive,
      scanPlan,
      crossBrowser,
      performance,
    );
    res.status(202).json(run);
  });

  router.post('/:runId/cancel', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const updated = await runService.cancelRun(runId);
    res.status(202).json(updated);
  });

  router.get('/:runId/pages/:pageId', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const pageId = parseUuidParam(req.params.pageId, 'pageId');
    const page = await runService.getCrawlPage(runId, pageId);
    if (!page) {
      throw new HttpError(404, 'PAGE_NOT_FOUND', `Page ${pageId} was not found for run ${runId}.`);
    }
    res.status(200).json(page);
  });

  router.get('/:runId/links', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const payload = await runService.getCrawlLinks(runId, { status, q });
    if (!payload) {
      throw new HttpError(404, 'LINKS_NOT_FOUND', `Link results were not found for run ${runId}.`);
    }
    res.status(200).json(payload);
  });

  router.get('/:runId/groups', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const classification =
      typeof req.query.classification === 'string' ? req.query.classification : undefined;
    const severity = typeof req.query.severity === 'string' ? req.query.severity : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const confidence = typeof req.query.confidence === 'string' ? req.query.confidence : undefined;
    const page = typeof req.query.page === 'string' ? req.query.page : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const payload = await runService.getCrawlGroups(runId, {
      classification,
      severity,
      category,
      confidence,
      page,
      q,
    });
    if (!payload) {
      throw new HttpError(
        404,
        'GROUPS_NOT_FOUND',
        `Grouped findings were not found for run ${runId}.`,
      );
    }
    res.status(200).json(payload);
  });

  router.get('/:runId/accessibility', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const payload = await runService.getAccessibilityReport(runId, {
      bucket: typeof req.query.bucket === 'string' ? req.query.bucket : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      ruleId: typeof req.query.ruleId === 'string' ? req.query.ruleId : undefined,
      wcagLevel: typeof req.query.wcagLevel === 'string' ? req.query.wcagLevel : undefined,
      page: typeof req.query.page === 'string' ? req.query.page : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    if (!payload) {
      throw new HttpError(
        404,
        'ACCESSIBILITY_NOT_FOUND',
        `Accessibility results were not found for run ${runId}.`,
      );
    }
    res.status(200).json(payload);
  });

  router.get('/:runId/responsive', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const payload = await runService.getResponsiveReport(runId, {
      viewport: typeof req.query.viewport === 'string' ? req.query.viewport : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      classification:
        typeof req.query.classification === 'string' ? req.query.classification : undefined,
      checkId: typeof req.query.checkId === 'string' ? req.query.checkId : undefined,
      page: typeof req.query.page === 'string' ? req.query.page : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    if (!payload) {
      throw new HttpError(
        404,
        'RESPONSIVE_NOT_FOUND',
        `Responsive results were not found for run ${runId}.`,
      );
    }
    res.status(200).json(payload);
  });

  router.get('/:runId/cross-browser', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const payload = await runService.getCrossBrowserReport(runId, {
      engine: typeof req.query.engine === 'string' ? req.query.engine : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      classification:
        typeof req.query.classification === 'string' ? req.query.classification : undefined,
      checkId: typeof req.query.checkId === 'string' ? req.query.checkId : undefined,
      page: typeof req.query.page === 'string' ? req.query.page : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    if (!payload) {
      throw new HttpError(
        404,
        'CROSS_BROWSER_NOT_FOUND',
        `Cross-browser results were not found for run ${runId}.`,
      );
    }
    res.status(200).json(payload);
  });

  router.get('/:runId/performance', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const payload = await runService.getPerformanceReport(runId, {
      profile: typeof req.query.profile === 'string' ? req.query.profile : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      classification:
        typeof req.query.classification === 'string' ? req.query.classification : undefined,
      severity: typeof req.query.severity === 'string' ? req.query.severity : undefined,
      page: typeof req.query.page === 'string' ? req.query.page : undefined,
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
    });
    if (!payload) {
      throw new HttpError(
        404,
        'PERFORMANCE_NOT_FOUND',
        `Performance results were not found for run ${runId}.`,
      );
    }
    res.status(200).json(payload);
  });

  router.get('/:runId', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const run = await runService.getRun(runId);
    if (!run) {
      throw new HttpError(404, 'RUN_NOT_FOUND', `Run ${runId} was not found.`);
    }
    res.status(200).json(run);
  });

  router.get('/:runId/artifacts/:artifactId', async (req, res) => {
    const runId = parseUuidParam(req.params.runId, 'runId');
    const artifactId = parseUuidParam(req.params.artifactId, 'artifactId');
    const filePath = await runService.getArtifactFilePath(runId, artifactId);
    if (!filePath) {
      throw new HttpError(404, 'ARTIFACT_NOT_FOUND', 'Requested artifact was not found.');
    }

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    const stream = createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({
          error: {
            code: 'ARTIFACT_READ_ERROR',
            message: 'Unable to read stored artifact file.',
          },
        });
      }
    });
    stream.pipe(res);
  });

  return router;
}
