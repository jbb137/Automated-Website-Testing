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
      const run = await runService.startExternalUrlRun(parsed.url, parsed.authorized);
      res.status(202).json(run);
      return;
    }
    const run = await runService.startDemoRun(parsed.targetId);
    res.status(202).json(run);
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
