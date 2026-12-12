// Fault rows that need the worker: the API's runTask and task store on the Firestore emulator, running the research package's
// real pipeline (not a stub) against the providers package's fake Valyu and a scripted model. Each test first proves its fault
// fired, then checks the outcome, and every finished task's view must pass the same code checks as a real report.
// Needs the Firestore emulator: start one, then `FIRESTORE_EMULATOR_HOST=<host:port> npx vitest run
// evals/src/faults/worker-faults.test.ts` (from app/). Alone on a quiet run each row takes at most ~4 s; the
// 60 s limit is headroom for a slow machine. Sharing one emulator with the store tests at once can stall these rows:
// the real pipeline runs six searches at once, each a transaction on the same task document.
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { DEFAULT_STORE_CONFIG, createStore } from '@research-service/api/src/store/store.ts';
import { runTask, writerReserveUsd, type WorkerDeps } from '@research-service/api/src/worker/run-task.ts';
import { createPacer, createValyuClient, faultOnce, type Clock, type Faults } from '@research-service/providers';
import { startFakeValyu, type FakeValyu } from '@research-service/providers/testing';
import { PIPELINE_LIMITS, runPipeline } from '@research-service/research';
import { TaskView } from '@research-service/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { checkTask } from '../checks/report-checks.ts';
import { PLAN, pipelineModel, QUESTION } from '../testing/pipeline-model.ts';
import { assertFired, FAULT_ROWS } from './table.ts';

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
// A skipped test reads as a pass at a glance: say loudly that these rows did not run.
if (!emulator) process.stderr.write('\n*** Worker fault rows 2-6, 14, 18 did NOT run: no FIRESTORE_EMULATOR_HOST. See the top of this file. ***\n\n');
const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);
const LEASE_MS = 5_000;

let fakes: FakeValyu[] = [];
let dbs: Firestore[] = [];
afterEach(async () => {
  await Promise.all([...fakes.map((f) => f.close()), ...dbs.map((d) => d.terminate())]);
  fakes = [];
  dbs = [];
});

async function setup(opts: { faults?: Faults; maxRuntimeMs?: number; taskCapUsd?: number } = {}) {
  const time = { t: T0 };
  const clock: Clock = { now: () => time.t, sleep: async () => {} };
  const db = new Firestore({ projectId: `evals-${randomUUID()}`, ignoreUndefinedProperties: true });
  dbs.push(db);
  const model = pipelineModel();
  const store = createStore(db, {
    ...DEFAULT_STORE_CONFIG,
    ...(opts.taskCapUsd ? { taskCapUsd: opts.taskCapUsd } : {}),
    writerReserveUsd: writerReserveUsd(model, PIPELINE_LIMITS),
    leaseMs: LEASE_MS,
    now: clock.now,
  });
  const fake = await startFakeValyu();
  fakes.push(fake);
  const valyu = createValyuClient({ apiKey: 'test', baseUrl: fake.baseUrl, clock, pacer: createPacer(0, clock), timeoutMs: 2_000 });
  const shutdown = new AbortController();
  const deps: WorkerDeps = {
    db, store, valyu, model, runPipeline, limits: PIPELINE_LIMITS,
    config: { heartbeatMs: 1_000, maxRuntimeMs: opts.maxRuntimeMs ?? 480_000, followUpArm: 'off' },
    clock, shutdown: shutdown.signal,
    ...(opts.faults ? { faults: opts.faults } : {}),
  };
  const created = await store.createTask({ clientId: 'evals', idempotencyKey: randomUUID(), question: QUESTION });
  if (created.kind !== 'created') throw new Error(created.kind);
  return { store, deps, fake, model, time, shutdown, taskId: created.task.id };
}

const row = (n: number) => FAULT_ROWS.find((r) => r.row === n)!;
const title = (n: number) => `row ${n}: ${row(n).fault} → ${row(n).expected}`;

/** The finished task's public view: valid, with the expected outcome, and passing every code check that applies. */
async function finished(store: Awaited<ReturnType<typeof setup>>['store'], taskId: string, outcome: string) {
  const view = await store.getTask(taskId);
  expect(TaskView.safeParse(view).success).toBe(true);
  expect(view!.outcome).toBe(outcome);
  const failed = checkTask({ task: view! }).filter((c) => c.status === 'fail');
  expect(failed).toEqual([]);
  return view!;
}

describe.skipIf(!emulator)('fault rows that need the worker, on research\'s real pipeline', { timeout: 60_000 }, () => {
  it(title(2), async () => {
    const { store, deps, fake, model, taskId } = await setup();
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    const paid = [fake.charges.length, model.calls.length];
    const again = await runTask(deps, taskId);
    assertFired(2, again.outcome === 'already_final' ? 1 : 0, 'the second delivery was not seen as a repeat');
    expect(again.status).toBe(200);
    expect([fake.charges.length, model.calls.length]).toEqual(paid); // the repeat paid for nothing
    await finished(store, taskId, row(2).expected);
  });

  it(title(3), async () => {
    const { store, deps, fake, taskId } = await setup();
    const answers = await Promise.all([runTask(deps, taskId), runTask(deps, taskId)]);
    const turnedAway = answers.filter((a) => a.outcome === 'lease_held' || a.outcome === 'already_final').length;
    assertFired(3, turnedAway, 'the two deliveries did not overlap');
    expect(answers.filter((a) => a.outcome === 'complete')).toHaveLength(1);
    // The task ran once: every search was charged once, never twice for the same query.
    const queries = fake.charges.map((c) => c.query);
    expect(new Set(queries).size).toBe(queries.length);
    await finished(store, taskId, row(3).expected);
  });

  it(title(4), async () => {
    const { store, deps, fake, taskId, shutdown } = await setup();
    fake.setFaults(({ index }) => (index === 0 ? { hang: true } : undefined));
    setTimeout(() => shutdown.abort(), 200);
    const first = await runTask(deps, taskId);
    assertFired(4, first.outcome === 'shutting_down' ? 1 : 0, 'the worker did not see the shutdown');
    expect(first.status).toBe(503);
    expect(await runTask({ ...deps, shutdown: new AbortController().signal }, taskId)).toEqual({ status: 200, outcome: 'complete' });
    await finished(store, taskId, row(4).expected);
  });

  it(title(5), async () => {
    const faults = faultOnce('afterLedgerCommit', (step) => step.startsWith('search-1-'));
    const { store, deps, fake, time, taskId } = await setup({ faults });
    await expect(runTask(deps, taskId)).rejects.toThrow('simulated crash');
    assertFired(5, faults.fired.length, 'no crash after a search was committed');
    expect(await runTask(deps, taskId)).toMatchObject({ status: 503, outcome: 'lease_held' }); // the lease still holds
    time.t += LEASE_MS + 1;
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    // The search committed before the crash is replayed from the ledger, never paid for again. Searches still in
    // flight at the crash may have been charged, so they run again and the lost calls are counted as possibly
    // charged, not as free.
    const committed = Number(/search-1-(\d+)$/.exec(faults.fired[0]!)![1]);
    const committedQuery = PLAN.subQuestions.flatMap((q) => q.queries)[committed]!;
    const charged = (q: string) => fake.charges.filter((c) => c.query === q).length;
    expect(charged(committedQuery)).toBe(1);
    const repeats = fake.charges.length - new Set(fake.charges.map((c) => c.query)).size;
    if (repeats > 0) expect((await store.readTaskDoc(taskId))?.budget.possiblyChargedUsd).toBeGreaterThan(0);
    await finished(store, taskId, row(5).expected);
  });

  it(title(6), async () => {
    const faults = faultOnce('afterPaidCall', (step) => step.startsWith('write-'));
    const { store, deps, model, time, taskId } = await setup({ faults });
    await expect(runTask(deps, taskId)).rejects.toThrow('simulated crash');
    assertFired(6, faults.fired.length, 'no crash after the writer call');
    const callsBefore = model.calls.length;
    time.t += LEASE_MS + 1;
    expect(await runTask(deps, taskId)).toEqual({ status: 200, outcome: 'complete' });
    // Only the writer ran again: plan and gap check were not repeated.
    expect(model.calls.length - callsBefore).toBe(1);
    expect((await store.readTaskDoc(taskId))?.budget.possiblyChargedUsd).toBeGreaterThan(0); // the lost call is counted
    await finished(store, taskId, row(6).expected);
  });

  it(title(14), async () => {
    const { store, deps, fake, model, taskId } = await setup({ taskCapUsd: 0.01 });
    const answer = await runTask(deps, taskId);
    assertFired(14, answer.outcome === 'budget_exceeded' && fake.calls.length === 0 && model.calls.length === 0 ? 1 : 0, 'the start check let the task run');
    expect(answer).toEqual({ status: 200, outcome: row(14).expected });
    expect(TaskView.safeParse(await store.getTask(taskId)).success).toBe(true);
  });

  it.each(['provider_error', 'timeout', 'no_sources'] as const)('simulateFailure %s: ends visibly failed, marked simulated, with no paid call', async (reason) => {
    const { store, deps, fake, model } = await setup();
    const created = await store.createTask({ clientId: 'evals', idempotencyKey: randomUUID(), question: QUESTION, options: { simulateFailure: reason } });
    if (created.kind !== 'created') throw new Error(created.kind);
    expect(await runTask(deps, created.task.id)).toEqual({ status: 200, outcome: reason });
    const view = await store.getTask(created.task.id);
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(view).toMatchObject({ status: 'failed', outcome: reason, simulated: true });
    expect(view!.error!.message.length).toBeGreaterThan(0);
    expect([fake.calls.length, model.calls.length]).toEqual([0, 0]);
  });

  it(title(18), async () => {
    const { store, deps, fake, taskId } = await setup({ maxRuntimeMs: 300 });
    fake.setFaults(() => ({ hang: true }));
    const answer = await runTask(deps, taskId);
    assertFired(18, fake.calls.filter((c) => c.fault?.hang).length, 'no search hung');
    expect(answer).toEqual({ status: 200, outcome: row(18).expected });
    expect(await store.getTask(taskId)).toMatchObject({ status: 'failed', outcome: 'timeout', error: { reason: 'timeout' } });
  });
});
