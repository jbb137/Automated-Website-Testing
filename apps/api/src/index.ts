import { createApiApp } from './app.js';
import { loadApiConfig } from './config.js';

const config = loadApiConfig();
const { app, runService } = createApiApp(config);

await runService.recoverInterruptedRuns();

const server = app.listen(config.port, config.host, () => {
  console.log(
    `[api] SiteLens QA API listening at http://${config.host}:${config.port} (demo target: ${config.demoSiteOrigin})`,
  );
});

const shutdown = (signal: string) => {
  console.log(`[api] Received ${signal}, shutting down...`);
  server.close(() => {
    void runService.waitForIdle().finally(() => {
      process.exit(0);
    });
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
