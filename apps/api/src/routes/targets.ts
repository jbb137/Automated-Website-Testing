import { Router } from 'express';
import { DEMO_TARGETS, type TargetsResponse } from '@sitelens/shared';

export function createTargetsRouter(): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const payload: TargetsResponse = {
      targets: [...DEMO_TARGETS],
    };
    res.status(200).json(payload);
  });

  return router;
}
