// Turns a backend result into the response our browser code receives. Never caches.
import type { BackendResult } from './backend';

export const NO_STORE = { 'cache-control': 'no-store' };

export function toResponse<T>(result: BackendResult<T>): Response {
  if (result.kind === 'not_modified') {
    return new Response(null, { status: 304, headers: { ...NO_STORE, ...(result.etag ? { etag: result.etag } : {}) } });
  }
  const headers = { ...NO_STORE, ...(result.kind === 'ok' && result.etag ? { etag: result.etag } : {}) };
  return Response.json(result.body, { status: result.status, headers });
}

export function badRequest(message: string): Response {
  return Response.json({ error: { code: 'validation_failed', message } }, { status: 400, headers: NO_STORE });
}
