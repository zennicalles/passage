// The only file that knows the backend's address and key. 'server-only' makes the build fail
// if browser code ever imports it, so the key cannot reach the client bundle through here.
import 'server-only';

import type { ApiErrorBody, CreateTaskRequest, TaskSummary, TaskView } from './contract';

// Task ids are short and URL-safe. Checked before they go into a URL, so no one can steer our request elsewhere.
const TASK_ID = /^[A-Za-z0-9_-]{1,64}$/;
export function isTaskId(id: string): boolean {
  return TASK_ID.test(id);
}

function config() {
  const url = process.env.BACKEND_URL;
  const key = process.env.BACKEND_API_KEY;
  if (!url || !key) throw new Error('BACKEND_URL and BACKEND_API_KEY must be set on the server.');
  return { url: url.replace(/\/$/, ''), key };
}

/**
 * The local layout preview (the /evals page filled with the invented numbers of evals/site/evals.sample.json) is for checking a design on a
 * local run against the fake backend. It is on only when asked for, never on a Vercel production deploy, and
 * only while the backend is on this machine.
 */
export function designPreviewEnabled(): boolean {
  if (process.env.DESIGN_PREVIEW !== '1' || process.env.VERCEL_ENV === 'production') return false;
  try {
    return ['localhost', '127.0.0.1'].includes(new URL(process.env.BACKEND_URL ?? '').hostname);
  } catch {
    return false;
  }
}

export type GateMode = 'all' | 'submit' | 'off';

/**
 * The access gate's settings. Fails closed: an unset or unknown SITE_GATE means 'all', and a missing code
 * unlocks nothing. Read on every request so a test can change it; never sent to the browser.
 */
export function gateSettings(): { mode: GateMode; code: string | null } {
  const raw = (process.env.SITE_GATE ?? '').trim();
  const mode: GateMode = raw === 'off' || raw === 'submit' ? raw : 'all';
  const code = (process.env.SITE_ACCESS_CODE ?? '').trim();
  return { mode, code: code.length >= 8 && code.length <= 128 ? code : null };
}

// Finished tasks a visitor can open at once, chosen by us. Comma-separated ids in an env var.
export function exampleTaskIds(): string[] {
  return (process.env.EXAMPLE_TASK_IDS ?? '').split(',').map((s) => s.trim()).filter(isTaskId).slice(0, 20);
}

export type BackendResult<T> =
  | { kind: 'ok'; status: number; body: T; etag?: string }
  | { kind: 'not_modified'; etag?: string }
  | { kind: 'error'; status: number; body: ApiErrorBody };

const TIMEOUT_MS = 10_000;

async function call<T>(path: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<BackendResult<T>> {
  const { url, key } = config();
  let res: Response;
  try {
    res = await fetch(`${url}${path}`, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${key}` },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { kind: 'error', status: 502, body: { error: { code: 'backend_unreachable', message: 'The research service did not answer. Retrying.' } } };
  }
  const etag = res.headers.get('etag') ?? undefined;
  if (res.status === 304) return { kind: 'not_modified', etag };
  const body = await res.json().catch(() => undefined);
  if (!res.ok) {
    const fallback: ApiErrorBody = { error: { code: 'backend_error', message: 'The research service answered with an error.' } };
    const safe = body && typeof body === 'object' && 'error' in body ? (body as ApiErrorBody) : fallback;
    return { kind: 'error', status: res.status, body: safe };
  }
  return { kind: 'ok', status: res.status, body: body as T, etag };
}

export function createTask(request: CreateTaskRequest, idempotencyKey: string, clientId: string) {
  return call<{ task: TaskSummary }>('/tasks', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey, 'x-client-id': clientId },
    body: JSON.stringify(request),
  });
}

export function getTask(id: string, ifNoneMatch?: string) {
  if (!isTaskId(id)) throw new Error('Invalid task id');
  return call<TaskView>(`/tasks/${id}`, { headers: ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {} });
}

export function listMyTasks(clientId: string) {
  return call<{ tasks: TaskSummary[] }>('/tasks?limit=20', { headers: { 'x-client-id': clientId } });
}

export function getTasksByIds(ids: string[]) {
  const safe = ids.filter(isTaskId).slice(0, 20);
  if (safe.length === 0) return Promise.resolve({ kind: 'ok', status: 200, body: { tasks: [] } } as BackendResult<{ tasks: TaskSummary[] }>);
  return call<{ tasks: TaskSummary[] }>(`/tasks?ids=${safe.join(',')}`);
}
