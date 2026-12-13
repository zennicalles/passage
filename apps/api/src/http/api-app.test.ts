// The whole flow in one process: HTTP request → store → queue → worker → store → HTTP response, on the Firestore
// emulator with the fake Valyu and the scripted model. `pnpm test:store` runs it.
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { afterEach, describe, expect, it } from 'vitest';
import { createPacer, createValyuClient } from '@research-service/providers';
import { createScriptedModel, startFakeValyu, type FakeValyu } from '@research-service/providers/testing';
import { ErrorBody, TaskSummary, TaskView } from '@research-service/shared';
import type { Logger } from '../log.ts';
import { dayOf } from '../store/ids.ts';
import { DEFAULT_STORE_CONFIG, createStore, type StoreConfig } from '../store/store.ts';
import { runTask, writerReserveUsd, type WorkerDeps } from '../worker/run-task.ts';
import { limits, stubPipeline } from '../worker/stub-pipeline.ts';
import { createApiApp } from './api-app.ts';
import { parseApiKeys } from './auth.ts';
import { createInProcessQueue, EnqueueFailed, type TaskQueue } from './queue.ts';
import { createWorkerApp } from './worker-app.ts';

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
if (!emulator) process.stderr.write('\n*** The API tests did NOT run: no Firestore emulator. Run `pnpm test:store` to run them. ***\n\n');

const KEY = 'k'.repeat(40);
const QUESTION = 'Does semaglutide reduce major cardiovascular events?';

let fakes: FakeValyu[] = [];
afterEach(async () => {
  await Promise.all(fakes.map((f) => f.close()));
  fakes = [];
});

async function setup(opts: { store?: Partial<StoreConfig>; queue?: 'run' | 'hold' | 'fail-once'; allowSimulated?: boolean } = {}) {
  const db = new Firestore({ projectId: `test-${randomUUID()}`, ignoreUndefinedProperties: true });
  const model = createScriptedModel(() => ({ text: 'The report' }));
  const store = createStore(db, { ...DEFAULT_STORE_CONFIG, writerReserveUsd: writerReserveUsd(model, limits), ...opts.store });
  const fake = await startFakeValyu();
  fakes.push(fake);
  const deps: WorkerDeps = {
    db,
    store,
    valyu: createValyuClient({ apiKey: 'test', baseUrl: fake.baseUrl, pacer: createPacer(0), timeoutMs: 2_000 }),
    model,
    runPipeline: stubPipeline,
    limits,
    config: { heartbeatMs: 1_000, maxRuntimeMs: 60_000, followUpArm: 'off' },
  };
  const logs: string[] = [];
  const log: Logger = (severity, message, fields) => void logs.push(JSON.stringify({ severity, message, ...fields }));
  const worker = createWorkerApp((taskId) => runTask(deps, taskId), log);
  // The local queue delivers through the worker's HTTP app, as Cloud Tasks would.
  const inProcess = createInProcessQueue(async (taskId) => {
    const res = await worker.request('/run', { method: 'POST', body: JSON.stringify({ taskId }), headers: { 'Content-Type': 'application/json' } });
    return res.status === 200 ? { status: 200, outcome: 'done' } : { status: 503, retryAfterSeconds: Number(res.headers.get('Retry-After') ?? 1), outcome: 'retry' };
  });
  const enqueued: string[] = [];
  let failNext = opts.queue === 'fail-once';
  const queue: TaskQueue = {
    async enqueue(taskId) {
      if (failNext) {
        failNext = false;
        throw new EnqueueFailed(500);
      }
      enqueued.push(taskId);
      if (opts.queue !== 'hold') await inProcess.enqueue(taskId);
    },
  };
  const app = createApiApp({ store, queue, apiKeys: parseApiKeys(JSON.stringify({ reviewer: KEY })), allowSimulatedFailures: opts.allowSimulated ?? false, log, deepCheck: async () => void (await db.collection('budgets').limit(1).get()) });
  const call = (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; key?: string | null } = {}) =>
    app.request(path, {
      method: init.method ?? 'GET',
      headers: { ...(init.key === null ? {} : { Authorization: `Bearer ${init.key ?? KEY}` }), 'Content-Type': 'application/json', ...init.headers },
      ...(init.body !== undefined ? { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) } : {}),
    });
  // Every create carries a fresh Idempotency-Key unless the test gives its own.
  const post = (body: unknown, headers: Record<string, string> = {}) => call('/tasks', { method: 'POST', body, headers: { 'Idempotency-Key': randomUUID(), ...headers } });
  return { app, store, fake, logs, enqueued, call, post, idle: () => inProcess.idle() };
}

describe.skipIf(!emulator)('API', { timeout: 30_000 }, () => {
  it('refuses a body over 16 KB, whether it states its length or arrives in chunks without one', async () => {
    const { app, post, enqueued } = await setup();
    const big = JSON.stringify({ question: 'x'.repeat(20_000) });
    const stated = await post(big, { 'Content-Length': String(big.length) });
    expect(stated.status).toBe(400);
    const chunks = new TextEncoder().encode(big);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < chunks.length; i += 4096) controller.enqueue(chunks.subarray(i, i + 4096));
        controller.close();
      },
    });
    const chunked = await app.request('/tasks', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' }, body: stream, duplex: 'half' } as RequestInit);
    expect(chunked.status).toBe(400);
    expect(ErrorBody.parse(await chunked.json()).error.message).toBe('The request body is too large.');
    expect(enqueued).toHaveLength(0);
  });

  it('runs a task end to end: 202 at once, then GET shows the finished report and its cost', async () => {
    const { post, call, idle, fake } = await setup();
    const res = await post({ question: QUESTION }, { 'Idempotency-Key': randomUUID() });
    expect(res.status).toBe(202);
    const { task } = (await res.json()) as { task: TaskSummary };
    expect(TaskSummary.safeParse(task).success).toBe(true);
    expect(task.status).toBe('queued');
    expect(res.headers.get('Location')).toBe(`/tasks/${task.id}`);

    await idle();
    const got = await call(`/tasks/${task.id}`);
    expect(got.status).toBe(200);
    const view = (await got.json()) as TaskView;
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ status: 'completed', outcome: 'complete', report: { markdown: 'The report (3 results)' }, pollAfterMs: 0 });
    expect(view.cost.byKind.valyuUsd).toBeCloseTo(fake.totalChargedUsd(), 5);
    expect(view.cost.lines!.length).toBeGreaterThan(0);

    // The ETag is the version: a poll with it gets 304 and no body.
    const etag = got.headers.get('ETag')!;
    expect(etag).toBe(`"${view.version}"`);
    const again = await call(`/tasks/${task.id}`, { headers: { 'If-None-Match': `W/${etag}` } });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
  });

  it('answers POST before any research runs: the task is only stored and queued', async () => {
    const { post, call, enqueued, fake } = await setup({ queue: 'hold' });
    const res = await post({ question: QUESTION });
    const { task } = (await res.json()) as { task: TaskSummary };
    expect(res.status).toBe(202);
    expect(enqueued).toEqual([task.id]);
    expect(fake.calls).toHaveLength(0);
    const view = (await (await call(`/tasks/${task.id}`)).json()) as TaskView;
    expect(view).toMatchObject({ status: 'queued', progress: { stage: 'queued' } });
    expect(view.pollAfterMs).toBeGreaterThan(0);
  });

  it('takes the plain request the brief describes, with no Idempotency-Key, and returns a queued task id', async () => {
    const { call } = await setup({ queue: 'hold' });
    const plain = () => call('/tasks', { method: 'POST', body: { question: QUESTION } });
    const first = await plain();
    expect(first.status).toBe(202);
    const { task } = (await first.json()) as { task: TaskSummary };
    expect(task).toMatchObject({ status: 'queued' });
    // No key, no replay: the same request again is a second task.
    const second = (await (await plain()).json()) as { task: TaskSummary };
    expect(second.task.id).not.toBe(task.id);
  });

  it('replays the same Idempotency-Key as the same task, and refuses it with a different question', async () => {
    const { post } = await setup({ queue: 'hold' });
    const key = randomUUID();
    const first = (await (await post({ question: QUESTION }, { 'Idempotency-Key': key })).json()) as { task: TaskSummary };
    const replay = await post({ question: QUESTION }, { 'Idempotency-Key': key });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { task: TaskSummary }).task.id).toBe(first.task.id);
    const conflict = await post({ question: `${QUESTION} In adults?` }, { 'Idempotency-Key': key });
    expect(conflict.status).toBe(409);
    expect(ErrorBody.parse(await conflict.json()).error.code).toBe('idempotency_conflict');
  });

  it('answers 503 enqueue_failed when the queue is down, and the same request again queues the saved task', async () => {
    const { post, enqueued } = await setup({ queue: 'fail-once' });
    const key = randomUUID();
    const failed = await post({ question: QUESTION }, { 'Idempotency-Key': key });
    expect(failed.status).toBe(503);
    expect(failed.headers.get('Retry-After')).toBe('5');
    const { error } = ErrorBody.parse(await failed.json());
    expect(error.code).toBe('enqueue_failed');
    expect(error.message).toContain('same Idempotency-Key');
    const retried = await post({ question: QUESTION }, { 'Idempotency-Key': key });
    expect(retried.status).toBe(200);
    expect(enqueued).toHaveLength(1);
  });

  it('without a key, a failed enqueue fails the saved task at once and gives its reservation back; a resend is a new task', async () => {
    const { call, store, enqueued } = await setup({ queue: 'fail-once' });
    const plain = () => call('/tasks', { method: 'POST', body: { question: QUESTION } });
    const day = dayOf(Date.now());
    const failed = await plain();
    expect(failed.status).toBe(503);
    expect(failed.headers.get('Retry-After')).toBe('5');
    const { error } = ErrorBody.parse(await failed.json());
    expect(error).toMatchObject({ code: 'enqueue_failed', retryAfterSeconds: 5 });
    expect(error.message).toMatch(/not started and nothing was spent/);
    expect(error.message).toContain('An Idempotency-Key header makes a resend safe');
    expect(error.message).not.toContain('same Idempotency-Key');
    const view = await store.getTask(error.taskId!);
    expect(view).toMatchObject({ status: 'failed', error: { reason: 'internal', retryable: true } });
    expect(view!.error!.message).toContain('never started');
    expect((await store.readDay(day))?.reservedUsd).toBeCloseTo(0, 9);
    const resent = await plain();
    expect(resent.status).toBe(202);
    const { task } = (await resent.json()) as { task: TaskSummary };
    expect(task.id).not.toBe(error.taskId);
    expect(enqueued).toEqual([task.id]);
    expect((await store.readDay(day))?.reservedUsd).toBeCloseTo(0.4, 9);
  });

  it('limits running tasks per client and spend per day, with Retry-After', async () => {
    const { post } = await setup({ queue: 'hold', store: { maxRunningPerClient: 1, dailyCapUsd: 1 } });
    expect((await post({ question: QUESTION }, { 'X-Client-Id': 'browser-a' })).status).toBe(202);
    const busy = await post({ question: QUESTION }, { 'X-Client-Id': 'browser-a' });
    expect(busy.status).toBe(429);
    expect(ErrorBody.parse(await busy.json()).error).toMatchObject({ code: 'too_many_running', retryAfterSeconds: 30 });
    // Another browser is another client: $0.80 of $1 now reserved, so a third task does not fit today.
    expect((await post({ question: QUESTION }, { 'X-Client-Id': 'browser-b' })).status).toBe(202);
    const full = await post({ question: QUESTION }, { 'X-Client-Id': 'browser-c' });
    expect(full.status).toBe(429);
    const body = ErrorBody.parse(await full.json());
    expect(body.error.code).toBe('daily_cap_reached');
    expect(Number(full.headers.get('Retry-After'))).toBe(body.error.retryAfterSeconds);
  });

  it('refuses a simulated failure unless the server allows it; allowed, it runs through the queue and worker', async () => {
    const off = await setup();
    const refused = await off.post({ question: QUESTION, options: { simulateFailure: 'no_sources' } });
    expect(refused.status).toBe(400);
    expect(ErrorBody.parse(await refused.json()).error.code).toBe('simulation_disabled');

    const on = await setup({ allowSimulated: true });
    const { task } = (await (await on.post({ question: QUESTION, options: { simulateFailure: 'no_sources' } })).json()) as { task: TaskSummary };
    await on.idle();
    const view = (await (await on.call(`/tasks/${task.id}`)).json()) as TaskView;
    expect(view).toMatchObject({ status: 'completed', outcome: 'no_evidence', simulated: true, sources: [] });
    expect(on.fake.calls).toHaveLength(0);
  });

  it('checks the key, the body and the ids, with a code a client can switch on', async () => {
    const { call, post } = await setup({ queue: 'hold' });
    for (const key of [null, 'wrong-key-wrong-key-wrong']) {
      const res = await call('/tasks', { method: 'POST', body: { question: QUESTION }, key });
      expect(res.status).toBe(401);
      expect(ErrorBody.parse(await res.json()).error.code).toBe('unauthorized');
    }
    expect((await call('/tasks/abc', { key: null })).status).toBe(401);
    for (const body of ['{not json', { question: 'short' }, { question: QUESTION, options: { dateRange: { from: '2024-01-01', to: '2020-01-01' } } }]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(ErrorBody.parse(await res.json()).error.code).toBe('validation_failed');
    }
    expect((await post({ question: QUESTION }, { 'Idempotency-Key': 'has spaces in it' })).status).toBe(400);
    expect((await call('/tasks/NOSUCHTASK')).status).toBe(404);
    expect((await call('/nowhere')).status).toBe(404);
  });

  it('lists tasks by id for anyone with a key, and pages only the asking browser\'s own', async () => {
    const { call, post } = await setup({ queue: 'hold' });
    const mine = (await (await post({ question: QUESTION }, { 'X-Client-Id': 'mine' })).json()) as { task: TaskSummary };
    const theirs = (await (await post({ question: QUESTION }, { 'X-Client-Id': 'theirs' })).json()) as { task: TaskSummary };
    const page = (await (await call('/tasks', { headers: { 'X-Client-Id': 'mine' } })).json()) as { tasks: TaskSummary[] };
    expect(page.tasks.map((t) => t.id)).toEqual([mine.task.id]);
    const byId = (await (await call(`/tasks?ids=${theirs.task.id},${mine.task.id}`, { headers: { 'X-Client-Id': 'mine' } })).json()) as { tasks: TaskSummary[] };
    expect(byId.tasks.map((t) => t.id).sort()).toEqual([mine.task.id, theirs.task.id].sort());
    // Ids that cannot be task ids are dropped; when none is left the answer is an empty list, not a 500.
    const none = await call(`/tasks?ids=${encodeURIComponent('not/an id,{x}')}`);
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ tasks: [] });
    expect((await call('/tasks?cursor=garbage')).status).toBe(400);
  });

  it('logs the route, status and key name, never the key or the question', async () => {
    const { post, idle, logs, call } = await setup();
    const { task } = (await (await post({ question: QUESTION })).json()) as { task: TaskSummary };
    await idle();
    await call(`/tasks/${task.id}`);
    const all = logs.join('\n');
    expect(all).not.toContain(KEY);
    expect(all).not.toContain('semaglutide');
    expect(logs.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ message: 'request', route: '/tasks/:id', status: 200, key: 'reviewer' }));
    expect(logs.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ message: 'run: done', taskId: task.id, outcome: 'complete', status: 200 }));
  });

  it('shows a task abandoned past its 30-minute wall clock as failed/timeout on the next GET, and frees the day', async () => {
    const clock = { t: Date.now() };
    const day = dayOf(clock.t);
    const { post, call, store } = await setup({ queue: 'hold', store: { now: () => clock.t } });
    const { task } = (await (await post({ question: QUESTION })).json()) as { task: TaskSummary };
    clock.t += 30 * 60_000;
    const view = (await (await call(`/tasks/${task.id}`)).json()) as TaskView;
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ status: 'failed', outcome: 'timeout', error: { reason: 'timeout', retryable: true }, pollAfterMs: 0 });
    expect((await store.readTaskDoc(task.id))!.version).toBe(view.version);
    expect((await store.readDay(day))!.reservedUsd).toBe(0);
  });

  it('answers /health without a key, and ?deep=1 reads the store', async () => {
    const { call } = await setup();
    const res = await call('/health?deep=1', { key: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', version: '0.1.0' });
  });
});

describe('worker /run', () => {
  it('drops a malformed body with 200, and passes a 503 on with Retry-After', async () => {
    const app = createWorkerApp(async () => ({ status: 503, retryAfterSeconds: 30, outcome: 'lease_held' }), () => {});
    expect((await app.request('/run', { method: 'POST', body: 'nope' })).status).toBe(200);
    const res = await app.request('/run', { method: 'POST', body: JSON.stringify({ taskId: 'T' }) });
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBe('30');
  });
});

describe('worker /sweep (no emulator needed)', () => {
  it('runs the sweep, answers 200 with how many it repaired, and logs it', async () => {
    const logs: { severity: string; message: string; fields?: Record<string, unknown> }[] = [];
    const app = createWorkerApp(async () => ({ status: 200, outcome: 'done' }) as never, (severity, message, fields) => void logs.push({ severity, message, fields }), async () => 3);
    const res = await app.request('/sweep', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ repaired: 3 });
    expect(logs).toMatchObject([{ severity: 'INFO', message: 'sweep: done', fields: { repaired: 3 } }]);
  });

  it('answers 500 and logs the error when the sweep fails, so the next scheduled call tries again', async () => {
    const logs: { severity: string; message: string }[] = [];
    const app = createWorkerApp(async () => ({ status: 200, outcome: 'done' }) as never, (severity, message) => void logs.push({ severity, message }), async () => {
      throw new Error('firestore unavailable');
    });
    const res = await app.request('/sweep', { method: 'POST' });
    expect(res.status).toBe(500);
    expect(ErrorBody.parse(await res.json()).error.code).toBe('internal');
    expect(logs).toMatchObject([{ severity: 'ERROR', message: 'sweep: failed' }]);
  });

  it('has no /sweep when the worker is built without one', async () => {
    const app = createWorkerApp(async () => ({ status: 200, outcome: 'done' }) as never, () => {});
    expect((await app.request('/sweep', { method: 'POST' })).status).toBe(404);
  });
});

describe('an unexpected error in a request (no emulator needed)', () => {
  const key = 'sk-ant-api03-AnotherFakeKeyForThisTest7';
  const boom = () => new RangeError(`bad offset with ${key} {"body":"a provider's reply"}`);

  it('the api answers 500 and logs the name, the redacted message and frames: never the key or a body', async () => {
    const logs: { message: string; fields: Record<string, unknown> }[] = [];
    const log: Logger = (_s, message, fields = {}) => void logs.push({ message, fields });
    const store = { getTask: async () => { throw boom(); } } as unknown as Parameters<typeof createApiApp>[0]['store'];
    const queue: TaskQueue = { enqueue: async () => {} };
    const app = createApiApp({ store, queue, apiKeys: parseApiKeys(JSON.stringify({ reviewer: KEY })), allowSimulatedFailures: false, log, deepCheck: async () => {} });
    const res = await app.request('/tasks/abcdefghijklmnopqrst', { headers: { Authorization: `Bearer ${KEY}` } });
    expect(res.status).toBe(500);
    const line = logs.find((l) => l.message === 'unhandled')!;
    expect(line.fields).toMatchObject({ name: 'RangeError', message: 'bad offset with [secret] [body removed]' });
    expect(JSON.stringify(logs)).not.toContain(key);
    expect(JSON.stringify(logs)).not.toContain("a provider's reply");
    expect(String(line.fields.stack)).toContain('api-app.test.ts');
    expect(JSON.stringify(await res.json())).not.toContain('bad offset');
  });

  it('the worker logs a crashed attempt the same way, and answers 500 so the queue retries', async () => {
    const logs: { message: string; fields: Record<string, unknown> }[] = [];
    const log: Logger = (_s, message, fields = {}) => void logs.push({ message, fields });
    const app = createWorkerApp(async () => { throw boom(); }, log);
    const res = await app.request('/run', { method: 'POST', body: JSON.stringify({ taskId: 'abcdefghijklmnopqrst' }), headers: { 'Content-Type': 'application/json' } });
    expect(res.status).toBe(500);
    const line = logs.find((l) => l.message === 'run: crashed')!;
    expect(line.fields).toMatchObject({ taskId: 'abcdefghijklmnopqrst', name: 'RangeError' });
    expect(String(line.fields.message)).toMatch(/^bad offset with .*\[body removed\]$/);
    expect(JSON.stringify(logs)).not.toContain(key);
  });
});
