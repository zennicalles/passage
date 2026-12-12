import type { Hono } from 'hono';
import type { HealthResponse } from '@research-service/shared';

export const VERSION = '0.1.0';

/**
 * GET /health: never calls Valyu or the model, so it is free and fast. With ?deep=1 it also makes one cheap read of
 * the task store and answers 503 if that fails.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function addHealth(app: Hono<any>, deepCheck?: () => Promise<void>): void {
  app.get('/health', async (c) => {
    const body: HealthResponse = { status: 'ok', version: VERSION, commit: process.env.GIT_COMMIT ?? 'dev' };
    if (c.req.query('deep') === '1' && deepCheck) {
      try {
        await deepCheck();
      } catch {
        return c.json({ ...body, status: 'unavailable' }, 503);
      }
    }
    return c.json(body);
  });
}
