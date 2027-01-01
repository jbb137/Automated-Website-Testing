import { Router } from 'express';
import { detectBrowserAvailability } from '@sitelens/engine';
import type { BrowsersResponse } from '@sitelens/shared';

export function createBrowsersRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const probe = req.query.probe === 'true' || req.query.probe === '1';
    const browsers = await detectBrowserAvailability({ probeLaunch: probe });
    const payload: BrowsersResponse = {
      browsers,
      checkedAt: new Date().toISOString(),
    };
    res.status(200).json(payload);
  });

  return router;
}
