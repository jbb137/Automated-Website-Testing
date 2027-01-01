import { Router } from 'express';
import { detectPerformanceAvailability } from '@sitelens/engine';

export function createPerformanceRouter(): Router {
  const router = Router();

  router.get('/status', async (req, res) => {
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
    const availability = await detectPerformanceAvailability({ forceRefresh });
    res.status(200).json(availability);
  });

  return router;
}
