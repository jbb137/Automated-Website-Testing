import { Router } from 'express';
import type { HealthResponse } from '@sitelens/shared';
import { API_VERSION } from '../config.js';
import type { RunService } from '../services/run-service.js';

async function checkDemoSiteHealth(demoSiteOrigin: string): Promise<boolean> {
  try {
    const probeUrl = new URL('/health', demoSiteOrigin).toString();
    const response = await fetch(probeUrl, {
      method: 'GET',
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function createHealthRouter(demoSiteOrigin: string, runService: RunService): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const demoSiteAvailable = await checkDemoSiteHealth(demoSiteOrigin);
    const payload: HealthResponse = {
      status: demoSiteAvailable ? 'ok' : 'degraded',
      service: 'sitelens-api',
      version: API_VERSION,
      timestamp: new Date().toISOString(),
      demoSiteOrigin,
      demoSiteAvailable,
      activeRunId: runService.getActiveRunId(),
    };
    res.status(200).json(payload);
  });

  return router;
}
