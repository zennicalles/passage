import { serve } from '@hono/node-server';
import type { Hono } from 'hono';

/** Listens on PORT (Cloud Run sets it) and closes cleanly on SIGTERM. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function listen(app: Hono<any>, name: string): void {
  const port = Number(process.env.PORT ?? 8080);
  const server = serve({ fetch: app.fetch, port }, () => {
    process.stdout.write(`${JSON.stringify({ severity: 'INFO', message: `${name} listening`, port })}\n`);
  });
  process.once('SIGTERM', () => server.close());
}
