// A fake of the research API, for building and testing the web app with no cloud, no Valyu and no model.
// It copies the real API: the same paths, headers, status codes and bodies, checked against packages/shared.
// Run: pnpm fake-backend with BACKEND_API_KEY set (and FAKE_PORT, FAKE_TICK_MS, FAKE_ALLOW_SIMULATED_FAILURES).
// It also serves finished examples by id: the live site's home-page examples (examples/live/, see live-examples.ts),
// sample-pcsk9 (a test fixture, fixtures/: real data that stays fixed when the examples are republished, so the
// tests that pin a real report's details do not change with them), sample-partial (stopped early),
// sample-nothing (nothing found: completed/no_evidence) and sample-failed (a simulated provider failure).

import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { SimulatedFailure as SimulatedFailureSchema, TaskView } from '@research-service/shared';
import type { CreateTaskRequest, SimulatedFailure } from '../lib/contract.ts';
import { liveExampleFiles } from './live-examples.ts';
import { viewAt, type FakeTask } from './timeline.ts';

export interface FakeOptions {
  apiKey: string;
  tickMs: number;
  allowSimulatedFailures: boolean;
  dailyCapReached?: boolean;
  now?: () => number;
  /** Finished tasks served unchanged, by id. */
  examples?: TaskView[];
}

// From the shared contract, so a fault the backend learns is accepted here too.
const SIMULATED: readonly SimulatedFailure[] = SimulatedFailureSchema.options;

function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, code: string, message: string) {
  send(res, status, { error: { code, message } });
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return undefined; }
}

// Same rule as the real API: the id comes from the client id and the idempotency key, so a replay finds the task.
const OPAQUE_KEY = /^[A-Za-z0-9._:-]{1,128}$/;

function taskIdFor(clientId: string, idempotencyKey: string): string {
  return createHash('sha256').update(`${clientId}:${idempotencyKey}`).digest('hex').slice(0, 20);
}

function validate(body: unknown): { ok: true; request: CreateTaskRequest } | { ok: false; message: string } {
  if (typeof body !== 'object' || body === null) return { ok: false, message: 'The body must be a JSON object.' };
  const { question, options } = body as Record<string, unknown>;
  if (typeof question !== 'string') return { ok: false, message: 'A question is required.' };
  const trimmed = question.trim();
  if (trimmed.length < 10 || trimmed.length > 2000) {
    return { ok: false, message: 'The question must be between 10 and 2,000 characters.' };
  }
  return { ok: true, request: { question: trimmed, options: (options ?? undefined) as CreateTaskRequest['options'] } };
}

/**
 * Saved task views from a real run (GET /tasks/{id} bodies), for checking the page on real data locally:
 * FAKE_EXTRA_EXAMPLES=<folder>[,<folder>]. Each file must pass the shared TaskView schema; one that does not is
 * reported by name and skipped. Served by their own ids, like the built-in examples.
 */
export function loadExtraExamples(folders?: string): TaskView[] {
  if (!folders) return [];
  return folders.split(',').map((f) => f.trim()).filter(Boolean).flatMap((folder) =>
    readdirSync(folder).filter((f) => f.endsWith('.json')).flatMap((f) => {
      const parsed = TaskView.safeParse(JSON.parse(readFileSync(`${folder}/${f}`, 'utf8')));
      // eslint-disable-next-line no-console -- a developer's local check: say which file was left out
      if (!parsed.success) { console.error(`FAKE_EXTRA_EXAMPLES: ${f} is not a valid TaskView; skipped`); return []; }
      return [parsed.data];
    }));
}

/** Finished tasks served as they are: real sources and passages from saved Valyu responses (see fixtures/). */
export function loadExamples(): TaskView[] {
  const file = fileURLToPath(new URL('./fixtures/pcsk9.json', import.meta.url));
  const partial = viewAt({
    id: 'sample-partial', createdAtMs: 0, partial: true,
    request: { question: 'Does drug X reduce outcome Y in adults with condition Z? (an example that stopped early)' },
  }, Number.MAX_SAFE_INTEGER, 1);
  // "Nothing found": on the live site a real task about an invented drug, ending completed/no_evidence.
  const nothing = viewAt({
    id: 'sample-nothing', createdAtMs: 0, nothingFound: true,
    request: { question: 'Does pelvorastat lower LDL cholesterol in adults with familial hypercholesterolaemia?' },
  }, Number.MAX_SAFE_INTEGER, 1);
  const failed = viewAt({
    id: 'sample-failed', createdAtMs: 0,
    request: { question: 'Do PCSK9 inhibitors reduce stroke in adults with atrial fibrillation?', options: { simulateFailure: 'provider_error' } },
  }, Number.MAX_SAFE_INTEGER, 1);
  return [
    ...liveExampleFiles().map((v) => TaskView.parse(v)),
    TaskView.parse(JSON.parse(readFileSync(file, 'utf8'))), TaskView.parse(partial), TaskView.parse(nothing), TaskView.parse(failed),
  ];
}

export function createFakeBackend(opts: FakeOptions): Server {
  const tasks = new Map<string, FakeTask>();
  const examples = new Map((opts.examples ?? []).map((t) => [t.id, t]));
  const now = opts.now ?? Date.now;

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake');

    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, { status: 'ok', version: 'fake', commit: 'fake' });
    }
    if (req.headers.authorization !== `Bearer ${opts.apiKey}`) {
      return sendError(res, 401, 'unauthorized', 'Missing or wrong API key.');
    }
    const clientId = typeof req.headers['x-client-id'] === 'string' ? req.headers['x-client-id'] : undefined;

    if (req.method === 'POST' && url.pathname === '/tasks') {
      const checked = validate(await readJson(req));
      if (!checked.ok) return sendError(res, 400, 'validation_failed', checked.message);
      // Same order and words as the real API: the key is optional; one that is sent must be well formed, checked
      // after the body and before anything else. Without a key, every POST starts a new task.
      const sent = req.headers['idempotency-key'];
      const key = typeof sent === 'string' ? sent : undefined;
      if (key !== undefined && !OPAQUE_KEY.test(key)) {
        return sendError(res, 400, 'validation_failed', 'Idempotency-Key must be 1-128 letters, digits or ._:- (a UUID works).');
      }
      const simulate = checked.request.options?.simulateFailure;
      if (simulate !== undefined) {
        if (!SIMULATED.includes(simulate)) return sendError(res, 400, 'validation_failed', 'Unknown simulateFailure value.');
        if (!opts.allowSimulatedFailures) return sendError(res, 400, 'simulation_disabled', 'Simulated failures are switched off on this server.');
      }
      if (opts.dailyCapReached) {
        return send(res, 429, { error: { code: 'daily_cap_reached', message: 'Today\'s research budget is used up. Try again tomorrow.', retryAfterSeconds: 3600 } });
      }
      const id = taskIdFor(clientId ?? '', key ?? randomUUID());
      const existing = tasks.get(id);
      if (existing) {
        const same = JSON.stringify(existing.request) === JSON.stringify(checked.request);
        if (!same) return sendError(res, 409, 'idempotency_conflict', 'This idempotency key was used for a different question.');
        return send(res, 200, { task: summary(viewAt(existing, now(), opts.tickMs)) });
      }
      const task: FakeTask = { id, clientId, request: checked.request, createdAtMs: now() };
      tasks.set(id, task);
      return send(res, 202, { task: summary(viewAt(task, now(), opts.tickMs)) });
    }

    if (req.method === 'GET' && url.pathname === '/tasks') {
      const ids = url.searchParams.get('ids');
      const list = ids
        ? ids.split(',').slice(0, 20).map((id) => tasks.get(id)).filter((t): t is FakeTask => t !== undefined)
        : [...tasks.values()].filter((t) => clientId !== undefined && t.clientId === clientId)
            .sort((a, b) => b.createdAtMs - a.createdAtMs)
            .slice(0, Number(url.searchParams.get('limit') ?? 20));
      const shown = ids ? ids.split(',').slice(0, 20).flatMap((id) => {
        const example = examples.get(id);
        if (example) return [summary(example)];
        const task = tasks.get(id);
        return task ? [summary(viewAt(task, now(), opts.tickMs))] : [];
      }) : list.map((t) => summary(viewAt(t, now(), opts.tickMs)));
      return send(res, 200, { tasks: shown });
    }

    const match = url.pathname.match(/^\/tasks\/([A-Za-z0-9_-]{1,64})$/);
    if (req.method === 'GET' && match) {
      const task = tasks.get(match[1]);
      const example = examples.get(match[1]);
      if (!task && !example) return sendError(res, 404, 'not_found', 'No task with that id.');
      const view = example ?? viewAt(task!, now(), opts.tickMs);
      const etag = `"${view.version}"`;
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { etag });
        return res.end();
      }
      return send(res, 200, view, { etag });
    }

    return sendError(res, 404, 'not_found', 'No such route.');
  });
}

function summary(view: TaskView) {
  const { id, status, question, outcome, simulated, createdAt, startedAt, finishedAt, version, costUsd } = view;
  return { id, status, question, outcome, simulated, createdAt, startedAt, finishedAt, version, costUsd };
}

// Started directly (not imported by a test): listen on FAKE_PORT.
if (import.meta.main) {
  const apiKey = process.env.BACKEND_API_KEY;
  if (!apiKey) throw new Error('Set BACKEND_API_KEY for the fake backend.');
  const port = Number(process.env.FAKE_PORT ?? 8787);
  createFakeBackend({
    apiKey,
    tickMs: Number(process.env.FAKE_TICK_MS ?? 1500),
    allowSimulatedFailures: process.env.FAKE_ALLOW_SIMULATED_FAILURES !== 'false',
    dailyCapReached: process.env.FAKE_DAILY_CAP_REACHED === 'true',
    examples: [...loadExamples(), ...loadExtraExamples(process.env.FAKE_EXTRA_EXAMPLES)],
  // eslint-disable-next-line no-console -- the one line a developer needs when starting the fake by hand
  }).listen(port, () => console.log(`fake backend listening on http://localhost:${port}`));
}
