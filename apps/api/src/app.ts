import cors from 'cors';
import express, { type Express } from 'express';
import type { ApiConfig } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';
import { createBrowsersRouter } from './routes/browsers.js';
import { createHealthRouter } from './routes/health.js';
import { createPerformanceRouter } from './routes/performance.js';
import { createRunsRouter } from './routes/runs.js';
import { createTargetsRouter } from './routes/targets.js';
import { RunService, type ScanExecutor } from './services/run-service.js';
import { JsonRunRepository } from './storage/json-store.js';
import type { RunRepository } from './storage/repository.js';

export interface AppDependencies {
  repository?: RunRepository;
  runService?: RunService;
  scanExecutor?: ScanExecutor;
}

export interface CreatedApiApp {
  app: Express;
  repository: RunRepository;
  runService: RunService;
}

export function createApiApp(config: ApiConfig, dependencies: AppDependencies = {}): CreatedApiApp {
  const repository = dependencies.repository ?? new JsonRunRepository(config.dataDir);
  const runService =
    dependencies.runService ??
    new RunService({
      repository,
      demoSiteOrigin: config.demoSiteOrigin,
      navigationTimeoutMs: config.navigationTimeoutMs,
      screenshotTimeoutMs: config.screenshotTimeoutMs,
      runTimeoutMs: config.runTimeoutMs,
      externalScanEnabled: config.externalScanEnabled,
      siteCrawlEnabled: config.siteCrawlEnabled,
      externalScanLimits: config.externalScanLimits,
      scanExecutor: dependencies.scanExecutor,
    });

  const app = express();
  app.disable('x-powered-by');

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
    }),
  );

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(express.json({ limit: '64kb' }));

  app.use('/api/health', createHealthRouter(config, runService));
  app.use('/api/browsers', createBrowsersRouter());
  app.use('/api/performance', createPerformanceRouter());
  app.use('/api/targets', createTargetsRouter());
  app.use('/api/runs', createRunsRouter(runService));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return { app, repository, runService };
}
