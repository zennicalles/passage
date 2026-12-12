import type { Hono } from 'hono';
import type { HealthResponse } from '@research-service/shared';

export const VERSION = '0.1.0';

/** GET /health: never calls Valyu or the model, so it is free and fast. */
export function addHealth(app: Hono): void {
  app.get('/health', (c) => c.json({ status: 'ok', version: VERSION, commit: process.env.GIT_COMMIT ?? 'dev' } satisfies HealthResponse));
}
