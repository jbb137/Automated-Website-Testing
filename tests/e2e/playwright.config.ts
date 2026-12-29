import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const currentDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(currentDir, '..', '..');
const e2eDataDir = resolve(repoRoot, 'test-results', 'e2e-data');

const E2E_DEMO_PORT = 4184;
const E2E_API_PORT = 3011;
const E2E_WEB_PORT = 5183;

export default defineConfig({
  testDir: currentDir,
  timeout: 60_000,
  expect: {
    timeout: 20_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${E2E_WEB_PORT}`,
    headless: true,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'npm run start --workspace=@sitelens/demo-site',
      cwd: repoRoot,
      url: `http://127.0.0.1:${E2E_DEMO_PORT}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        DEMO_SITE_PORT: String(E2E_DEMO_PORT),
      },
    },
    {
      command: 'npm run start --workspace=@sitelens/api',
      cwd: repoRoot,
      url: `http://127.0.0.1:${E2E_API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        API_PORT: String(E2E_API_PORT),
        DEMO_SITE_ORIGIN: `http://127.0.0.1:${E2E_DEMO_PORT}`,
        SITELENS_DATA_DIR: e2eDataDir,
      },
    },
    {
      command: `npx vite --host 127.0.0.1 --port ${E2E_WEB_PORT} --strictPort --bypass-lock`,
      cwd: resolve(repoRoot, 'apps', 'web'),
      url: `http://127.0.0.1:${E2E_WEB_PORT}`,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        ...process.env,
        VITE_API_TARGET: `http://127.0.0.1:${E2E_API_PORT}`,
      },
    },
  ],
});
