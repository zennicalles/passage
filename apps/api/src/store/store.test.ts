// Runs against the Firestore emulator. `pnpm test:store` starts one, runs this file and stops it.
// A plain `pnpm test` without FIRESTORE_EMULATOR_HOST skips these tests and says so.
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { describe, expect, it } from 'vitest';
import { createRunStep } from '@research-service/providers';
import { TaskView, type Report, type StepSpec } from '@research-service/shared';
import { createFirestoreLedger, type OverCharge } from './ledger.ts';
import { DEFAULT_STORE_CONFIG, LeaseLost, createStore, type StoreConfig } from './store.ts';
import type { Logger } from '../log.ts';
import { dayOf } from './ids.ts';

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
if (!emulator) {
  process.stderr.write('\n*** The store tests did NOT run: no Firestore emulator. Run `pnpm test:store` to run them. ***\n\n');
}
const T0 = Date.UTC(2026, 11, 12, 9, 0, 0);

function setup(overrides: Partial<StoreConfig> = {}) {
  const clock = { t: T0 };
  const db = new Firestore({ projectId: `test-${randomUUID()}`, ignoreUndefinedProperties: true });
  const config: StoreConfig = { ...DEFAULT_STORE_CONFIG, writerReserveUsd: 0.1, leaseMs: 5_000, now: () => clock.t, ...overrides };
  const store = createStore(db, config);
  return { db, store, clock, config };
}

const question = 'Does semaglutide reduce cardiovascular events?';
const report: Report = { markdown: 'Report [P1](https://example.org).', citationCheck: { cited: 1, resolved: 1 }, numbersNotFound: [] };
const never = new AbortController().signal;

async function createdId(store: ReturnType<typeof setup>['store'], key = randomUUID(), clientId = 'web') {
  const r = await store.createTask({ clientId, idempotencyKey: key, question });
  if (r.kind !== 'created') throw new Error(`expected created, got ${r.kind}`);
  return r.task.id;
}

async function claimed(store: ReturnType<typeof setup>['store'], id: string) {
  const c = await store.claim(id);
  if (c.kind !== 'claimed') throw new Error(`expected claimed, got ${c.kind}`);
  return c.generation;
}

describe.skipIf(!emulator)('store on the Firestore emulator', { timeout: 30_000 }, () => {
  describe('create', () => {
    it('reserves the task cap against the day, and a repeated key returns the same task', async () => {
      const { store } = setup();
      const key = randomUUID();
      const first = await store.createTask({ clientId: 'web', idempotencyKey: key, question });
      const again = await store.createTask({ clientId: 'web', idempotencyKey: key, question });
      expect(first.kind).toBe('created');
      expect(again).toMatchObject({ kind: 'existing', task: { id: first.kind === 'created' ? first.task.id : '' } });
      expect(await store.readDay(dayOf(T0))).toEqual({ reservedUsd: 0.4, spentUsd: 0, tasks: 1 });
    });

    it('answers a reused key with a different question as a conflict', async () => {
      const { store } = setup();
      const key = randomUUID();
      await store.createTask({ clientId: 'web', idempotencyKey: key, question });
      expect(await store.createTask({ clientId: 'web', idempotencyKey: key, question: 'A different question entirely?' })).toEqual({ kind: 'idempotency_conflict' });
    });

    it('lets two concurrent copies of one request make exactly one task', async () => {
      const { store } = setup();
      const key = randomUUID();
      const results = await Promise.all([1, 2, 3].map(() => store.createTask({ clientId: 'web', idempotencyKey: key, question })));
      expect(results.filter((r) => r.kind === 'created')).toHaveLength(1);
      expect(results.filter((r) => r.kind === 'existing')).toHaveLength(2);
      expect((await store.readDay(dayOf(T0)))?.tasks).toBe(1);
    });

    it('refuses a third running task for the same client, but not for another client', async () => {
      const { store } = setup();
      await createdId(store);
      await createdId(store);
      expect((await store.createTask({ clientId: 'web', idempotencyKey: randomUUID(), question })).kind).toBe('too_many_running');
      expect((await store.createTask({ clientId: 'reviewer', idempotencyKey: randomUUID(), question })).kind).toBe('created');
    });

    it('refuses a task the day cannot cover, and repairs stale tasks to make room', async () => {
      const { store, clock } = setup({ dailyCapUsd: 0.8 });
      const stale = await createdId(store, randomUUID(), 'a');
      await createdId(store, randomUUID(), 'b');
      const full = await store.createTask({ clientId: 'c', idempotencyKey: randomUUID(), question });
      expect(full).toMatchObject({ kind: 'daily_cap_reached' });
      expect(full.kind === 'daily_cap_reached' && full.retryAfterSeconds).toBe(15 * 3600);

      clock.t = T0 + 31 * 60_000;
      await createdId(store, randomUUID(), 'b2').catch(() => undefined);
      expect((await store.readTaskDoc(stale))?.outcome).toBe('timeout');
    });
  });

  describe('stale tasks: past the 30-minute wall clock, never finished', () => {
    function logged() {
      const lines: { severity: string; message: string; fields: Record<string, unknown> }[] = [];
      const log: Logger = (severity, message, fields = {}) => void lines.push({ severity, message, fields });
      return { lines, log };
    }

    it('a list by id repairs what it shows, returns the day its reservation, and warns once without the question', async () => {
      const { lines, log } = logged();
      const { store, clock } = setup({ log });
      const id = await createdId(store);
      expect((await store.readDay(dayOf(T0)))?.reservedUsd).toBeCloseTo(0.4, 9);
      clock.t += 31 * 60_000;
      expect(await store.getTasksByIds([id])).toMatchObject([{ id, status: 'failed', outcome: 'timeout' }]);
      expect((await store.readDay(dayOf(T0)))?.reservedUsd).toBeCloseTo(0, 9);
      expect(lines).toEqual([{ severity: 'WARNING', message: 'repaired stale task', fields: { taskId: id, was: 'queued', minutesPastDeadline: 1, via: 'list' } }]);
      expect(JSON.stringify(lines)).not.toContain('semaglutide');
      // Read again: it is final now, so nothing changes and nothing is logged.
      expect(await store.getTasksByIds([id])).toMatchObject([{ status: 'failed' }]);
      expect((await store.readDay(dayOf(T0)))?.reservedUsd).toBeCloseTo(0, 9);
      expect(lines).toHaveLength(1);
    });

    it("the browser's own task list repairs the same way", async () => {
      const { lines, log } = logged();
      const { store, clock } = setup({ log });
      const fresh = await createdId(store);
      clock.t += 31 * 60_000;
      const newer = await createdId(store);
      const page = await store.listTasks('web', 20);
      expect(page.tasks.map((t) => [t.id, t.status])).toEqual([[newer, 'queued'], [fresh, 'failed']]);
      expect(lines.map((l) => l.fields)).toEqual([{ taskId: fresh, was: 'queued', minutesPastDeadline: 1, via: 'list' }]);
    });

    it('leaves a task before its deadline alone: it may still be running', async () => {
      const { lines, log } = logged();
      const { store, clock } = setup({ log });
      const id = await createdId(store);
      await claimed(store, id);
      clock.t += 29 * 60_000;
      expect(await store.getTasksByIds([id])).toMatchObject([{ status: 'running' }]);
      expect((await store.listTasks('web', 20)).tasks).toMatchObject([{ status: 'running' }]);
      expect((await store.readDay(dayOf(T0)))?.reservedUsd).toBeCloseTo(0.4, 9);
      expect(lines).toEqual([]);
    });

    it('the scheduled sweep fails stale tasks nobody reads, batch after batch until none is left, and leaves fresh ones', async () => {
      const { lines, log } = logged();
      // Batches of 2 and 5 stale tasks: two full batches and a short one, so the sweep must go round three times.
      const { store, clock } = setup({ log, sweepBatch: 2 });
      const stale: string[] = [];
      for (let i = 0; i < 5; i++) stale.push(await createdId(store, randomUUID(), `client-${i}`));
      clock.t += 31 * 60_000;
      const fresh = await createdId(store, randomUUID(), 'fresh');
      expect(await store.sweepStaleTasks()).toBe(5);
      expect((await store.getTasksByIds([...stale, fresh])).map((t) => t.status)).toEqual([...stale.map(() => 'failed'), 'queued']);
      expect((await store.readDay(dayOf(T0)))?.reservedUsd).toBeCloseTo(0.4, 9);
      expect(lines.filter((l) => l.fields.via === 'sweep').map((l) => l.fields.taskId).sort()).toEqual([...stale].sort());
      expect(lines.filter((l) => l.fields.via !== 'sweep')).toEqual([]);
      // Nothing left: the next sweep repairs nothing and logs nothing.
      expect(await store.sweepStaleTasks()).toBe(0);
      expect(lines).toHaveLength(5);
    });

    it('a stale running task found by a claim, a page read or a create is reported too, each by where it was found', async () => {
      const { lines, log } = logged();
      const { store, clock } = setup({ log, dailyCapUsd: 0.4 });
      const byClaim = await createdId(store, randomUUID(), 'a');
      clock.t += 31 * 60_000;
      expect((await store.claim(byClaim)).kind).toBe('expired');
      const byRead = await createdId(store, randomUUID(), 'b');
      clock.t += 31 * 60_000;
      expect((await store.getTask(byRead))?.status).toBe('failed');
      const byCreate = await createdId(store, randomUUID(), 'c');
      clock.t += 31 * 60_000;
      expect((await store.createTask({ clientId: 'd', idempotencyKey: randomUUID(), question })).kind).toBe('created');
      expect(lines.map((l) => [l.fields.taskId, l.fields.via])).toEqual([[byClaim, 'claim'], [byRead, 'read'], [byCreate, 'create']]);
    });
  });

  describe('a task whose enqueue failed, with no Idempotency-Key', () => {
    it('is failed at once while still queued, and its reservation goes back to the day', async () => {
      const { store } = setup();
      const id = await createdId(store);
      expect(await store.failUnqueued(id)).toBe(true);
      expect(await store.getTask(id)).toMatchObject({ status: 'failed', error: { reason: 'internal' } });
      expect((await store.readDay(dayOf(T0)))?.reservedUsd).toBeCloseTo(0, 9);
      // Done once: a second call changes nothing.
      expect(await store.failUnqueued(id)).toBe(false);
    });

    it('is left alone once a worker has it: the enqueue got through after all', async () => {
      const { store } = setup();
      const id = await createdId(store);
      await claimed(store, id);
      expect(await store.failUnqueued(id)).toBe(false);
      expect((await store.getTask(id))?.status).toBe('running');
      expect((await store.readDay(dayOf(T0)))?.reservedUsd).toBeCloseTo(0.4, 9);
    });
  });

  describe('claim and lease', () => {
    it('claims a queued task, then answers a second claim with held while the lease lives', async () => {
      const { store } = setup();
      const id = await createdId(store);
      expect(await store.claim(id)).toMatchObject({ kind: 'claimed', generation: 1 });
      expect(await store.claim(id)).toEqual({ kind: 'held', retryAfterSeconds: 30 });
      expect((await store.readTaskDoc(id))?.status).toBe('running');
    });

    it('lets exactly one of several concurrent claims win', async () => {
      const { store } = setup();
      const id = await createdId(store);
      const results = await Promise.all([1, 2, 3, 4].map(() => store.claim(id)));
      expect(results.filter((r) => r.kind === 'claimed')).toHaveLength(1);
      expect(results.filter((r) => r.kind === 'held')).toHaveLength(3);
    });

    it('reclaims after the lease runs out, and the old worker gets LeaseLost on its next write', async () => {
      const { store, clock, db } = setup();
      const id = await createdId(store);
      const g1 = await claimed(store, id);
      clock.t += 6_000;
      const g2 = await claimed(store, id);
      expect(g2).toBe(g1 + 1);
      await expect(store.heartbeat(id, g1, 1000)).rejects.toBeInstanceOf(LeaseLost);
      await expect(store.updateProgress(id, g1, (p) => p)).rejects.toBeInstanceOf(LeaseLost);
      const zombie = createRunStep({ ledger: createFirestoreLedger(db, id, g1), owner: String(g1), signal: never });
      await expect(zombie({ key: 'plan-1-00', kind: 'model', worstCaseUsd: 0.01, run: async () => ({ value: 1, costUsd: 0 }) })).rejects.toBeInstanceOf(LeaseLost);
    });

    it('heartbeat extends the lease and adds up active time across attempts', async () => {
      const { store, clock } = setup();
      const id = await createdId(store);
      const g1 = await claimed(store, id);
      clock.t += 4_000;
      await store.heartbeat(id, g1, 4_000);
      clock.t += 4_000;
      expect(await store.claim(id)).toMatchObject({ kind: 'held' });
      await store.release(id, g1, 4_000);
      const g2 = await claimed(store, id);
      expect(await store.heartbeat(id, g2, 1_000)).toEqual({ activeMs: 9_000 });
    });

    it('a heartbeat that arrives after the release does not take the lease back', async () => {
      const { store } = setup();
      const id = await createdId(store);
      const g1 = await claimed(store, id);
      await store.release(id, g1, 0);
      await expect(store.heartbeat(id, g1, 1_000)).rejects.toBeInstanceOf(LeaseLost);
      expect((await store.readTaskDoc(id))?.lease.expiresAt).toBeNull();
      expect(await claimed(store, id)).toBe(g1 + 1);
    });

    it('a claim past the 30-minute wall clock fails the task as timed out and settles the day', async () => {
      const { store, clock } = setup();
      const id = await createdId(store);
      clock.t = T0 + 30 * 60_000;
      expect(await store.claim(id)).toEqual({ kind: 'expired' });
      expect(await store.claim(id)).toEqual({ kind: 'final' });
      expect(await store.readTaskDoc(id)).toMatchObject({ status: 'failed', outcome: 'timeout' });
      expect(await store.readDay(dayOf(T0))).toMatchObject({ reservedUsd: 0 });
    });

    it('answers a claim for an unknown task as missing', async () => {
      expect(await setup().store.claim('nope')).toEqual({ kind: 'missing' });
    });
  });

  describe('ledger', () => {
    const search = (key: string, run: StepSpec<unknown>['run'], worstCaseUsd = 0.05): StepSpec<unknown> => ({ key, kind: 'valyu', worstCaseUsd, run });

    it('replays a finished step after a restart instead of paying for it again', async () => {
      const { store, db, clock } = setup();
      const id = await createdId(store);
      const g1 = await claimed(store, id);
      let calls = 0;
      const run = async () => ({ value: { results: [[1, 2], [3]] }, costUsd: 0.01 * ++calls });
      await createRunStep({ ledger: createFirestoreLedger(db, id, g1), owner: String(g1), signal: never })(search('search-1-00', run));

      clock.t += 6_000;
      const g2 = await claimed(store, id);
      const replay = await createRunStep({ ledger: createFirestoreLedger(db, id, g2), owner: String(g2), signal: never })(search('search-1-00', run));
      expect(replay).toEqual({ status: 'done', value: { results: [[1, 2], [3]] }, replayed: true });
      expect(calls).toBe(1);
      expect((await store.readTaskDoc(id))?.budget).toMatchObject({ spentUsd: 0.01, reservedUsd: 0, paidSteps: 1 });
    });

    it('marks, logs once and shows a charge above the reservation, and puts the task at wrap-up', async () => {
      const { store, db } = setup();
      const id = await createdId(store);
      const g = await claimed(store, id);
      const told: OverCharge[] = [];
      const ledger = createFirestoreLedger(db, id, g, Date.now, (o) => told.push(o));
      const runStep = createRunStep({ ledger, owner: String(g), signal: never });
      await runStep(search('search-1-00', async () => ({ value: 'ok', costUsd: 0.02 })));
      expect(ledger.wrapUpReached()).toBe(false);
      await runStep(search('search-1-01', async () => ({ value: 'ok', costUsd: 0.07 })));
      expect(told).toEqual([{ step: 'search-1-01', reservationUsd: 0.05, costUsd: 0.07, overUsd: expect.closeTo(0.02, 12) }]);
      const doc = (await store.readTaskDoc(id))!;
      expect(doc.budget.spentUsd).toBeCloseTo(0.09, 12);
      expect(doc.budget.overChargeUsd).toBeCloseTo(0.02, 12);
      expect(ledger.wrapUpReached()).toBe(true);
      expect((await ledger.read('search-1-01'))?.overChargeUsd).toBeCloseTo(0.02, 12);
      expect((await ledger.read('search-1-00'))?.overChargeUsd).toBeUndefined();
      expect((await store.getTask(id))!.cost.overChargeUsd).toBe(0.02);
      const optional = await runStep({ ...search('search-2-00', async () => ({ value: 'ok', costUsd: 0.01 })), optional: true });
      expect(optional).toMatchObject({ status: 'skipped', reason: 'wrap_up' });
    });

    it('shows no over-charge when every call fit its reservation', async () => {
      const { store, db } = setup();
      const id = await createdId(store);
      const g = await claimed(store, id);
      await createRunStep({ ledger: createFirestoreLedger(db, id, g), owner: String(g), signal: never })(search('search-1-00', async () => ({ value: 'ok', costUsd: 0.05 })));
      expect('overChargeUsd' in (await store.getTask(id))!.cost).toBe(false);
    });

    it('counts a step another worker left pending as possibly charged, then runs it again', async () => {
      const { store, db, clock } = setup();
      const id = await createdId(store);
      const g1 = await claimed(store, id);
      await createFirestoreLedger(db, id, g1).begin({ key: 'search-1-00', kind: 'valyu', owner: String(g1), reserveUsd: 0.05, optional: false, fromWriterReserve: false });

      clock.t += 6_000;
      const g2 = await claimed(store, id);
      const outcome = await createRunStep({ ledger: createFirestoreLedger(db, id, g2), owner: String(g2), signal: never })(search('search-1-00', async () => ({ value: 'ok', costUsd: 0.02 })));
      expect(outcome).toMatchObject({ status: 'done', replayed: false });
      expect((await store.readTaskDoc(id))?.budget).toMatchObject({ spentUsd: 0.02, possiblyChargedUsd: 0.05, reservedUsd: 0, paidSteps: 2 });
    });

    it('keeps the budget exact when six searches run at once', async () => {
      const { store, db } = setup();
      const id = await createdId(store);
      const g = await claimed(store, id);
      const runStep = createRunStep({ ledger: createFirestoreLedger(db, id, g), owner: String(g), signal: never });
      const outcomes = await Promise.all(
        [0, 1, 2, 3, 4, 5].map((i) => runStep(search(`search-1-0${i}`, async () => ({ value: i, costUsd: 0.01 }), 0.04))),
      );
      expect(outcomes.every((o) => o.status === 'done')).toBe(true);
      const task = await store.readTaskDoc(id);
      expect(task?.budget.spentUsd).toBeCloseTo(0.06, 10);
      expect(task?.budget).toMatchObject({ reservedUsd: 0, paidSteps: 6 });
      expect(task?.costByKind.valyuUsd).toBeCloseTo(0.06, 10);
    });

    it('refuses steps that would break the cap, even when they race', async () => {
      const { store, db } = setup({ taskCapUsd: 0.4, writerReserveUsd: 0.2 });
      const id = await createdId(store);
      const g = await claimed(store, id);
      const runStep = createRunStep({ ledger: createFirestoreLedger(db, id, g), owner: String(g), signal: never });
      // 0.4 cap - 0.2 writer - 0.0126 compute leaves room for 3 searches at 0.05, not 4.
      const outcomes = await Promise.all([0, 1, 2, 3].map((i) => runStep(search(`search-1-0${i}`, async () => ({ value: i, costUsd: 0.05 })))));
      expect(outcomes.filter((o) => o.status === 'done')).toHaveLength(3);
      expect(outcomes.filter((o) => o.status === 'skipped')).toEqual([{ status: 'skipped', reason: 'cap' }]);
    });

    it('reports the 80% point from its own writes', async () => {
      const { store, db } = setup({ writerReserveUsd: 0 });
      const id = await createdId(store);
      const g = await claimed(store, id);
      const ledger = createFirestoreLedger(db, id, g);
      const runStep = createRunStep({ ledger, owner: String(g), signal: never });
      await runStep(search('search-1-00', async () => ({ value: 0, costUsd: 0.33 }), 0.35));
      expect(ledger.wrapUpReached()).toBe(true);
      expect(await runStep({ ...search('search-1-01', async () => ({ value: 1, costUsd: 0 }), 0.01), optional: true })).toEqual({ status: 'skipped', reason: 'wrap_up' });
    });
  });

  describe('final commit and reads', () => {
    it('writes the result, completes the task, releases the lease and settles the day in one go', async () => {
      const { store, db } = setup();
      const id = await createdId(store);
      const g = await claimed(store, id);
      await createRunStep({ ledger: createFirestoreLedger(db, id, g), owner: String(g), signal: never })({
        key: 'search-1-00', kind: 'valyu', worstCaseUsd: 0.05, run: async () => ({ value: 0, costUsd: 0.02 }),
      });
      await store.finish(id, g, { outcome: 'complete', result: { report, sources: [], sentences: [], headings: [] }, computeUsd: 0.003, activeMsDelta: 60_000 });

      const view = await store.getTask(id);
      expect(TaskView.safeParse(view).success).toBe(true);
      expect(view).toMatchObject({ status: 'completed', outcome: 'complete', pollAfterMs: 0, report, costUsd: 0.023, cost: { byKind: { valyuUsd: 0.02, computeUsd: 0.003 } } });
      expect(await store.readDay(dayOf(T0))).toMatchObject({ reservedUsd: 0, spentUsd: 0.023 });
      expect(await store.claim(id)).toEqual({ kind: 'final' });
      await expect(store.finish(id, g, { outcome: 'complete', result: { report, sources: [], sentences: [], headings: [] }, computeUsd: 0, activeMsDelta: 0 })).rejects.toBeInstanceOf(LeaseLost);
      expect((await store.readDay(dayOf(T0)))?.spentUsd).toBe(0.023);
    });

    it('fails a task with the user message, marking simulated failures as such', async () => {
      const { store } = setup();
      const r = await store.createTask({ clientId: 'web', idempotencyKey: randomUUID(), question, options: { simulateFailure: 'provider_error' } });
      const id = r.kind === 'created' ? r.task.id : '';
      const g = await claimed(store, id);
      await store.fail(id, g, { reason: 'provider_error', step: 'search-1-01', cause: { provider: 'valyu', kind: 'server', possiblyCharged: true, attempts: 3, httpStatus: 503 }, computeUsd: 0, activeMsDelta: 0 });
      const view = await store.getTask(id);
      expect(TaskView.safeParse(view).success).toBe(true);
      expect(view).toMatchObject({ status: 'failed', outcome: 'provider_error', simulated: true, error: { reason: 'provider_error', step: 'search-1-01', provider: 'valyu', retryable: true } });
      expect(view?.error?.message.startsWith('Simulated: ')).toBe(true);
      expect(JSON.stringify(view)).not.toContain('503');
    });

    it('fails a task left past its wall clock when it is read', async () => {
      const { store, clock } = setup();
      const id = await createdId(store);
      await claimed(store, id);
      clock.t = T0 + 31 * 60_000;
      const view = await store.getTask(id);
      expect(TaskView.safeParse(view).success).toBe(true);
      expect(view).toMatchObject({ status: 'failed', outcome: 'timeout', pollAfterMs: 0 });
    });

    it('returns a valid view while queued and running, with the polling pace slowing over time', async () => {
      const { store, clock } = setup();
      const id = await createdId(store);
      const queued = await store.getTask(id);
      expect(TaskView.safeParse(queued).success).toBe(true);
      expect(queued?.pollAfterMs).toBe(2_000);
      const g = await claimed(store, id);
      await store.updateProgress(id, g, (p) => ({ ...p, stage: 'searching', message: 'Searching (1 of 4)' }));
      clock.t += 60_000;
      const running = await store.getTask(id);
      expect(running).toMatchObject({ status: 'running', progress: { stage: 'searching' }, pollAfterMs: 4_000 });
      expect(running!.version).toBeGreaterThan(queued!.version);
    });

    it('lists a client\'s tasks newest first, in pages', async () => {
      const { store, clock } = setup();
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) {
        clock.t += 1000;
        ids.push(await createdId(store, randomUUID(), 'lister'));
        await store.claim(ids.at(-1)!).then(async (c) => c.kind === 'claimed' && store.fail(ids.at(-1)!, c.generation, { reason: 'internal', computeUsd: 0, activeMsDelta: 0 }));
      }
      const page1 = await store.listTasks('lister', 2);
      const page2 = await store.listTasks('lister', 2, page1.nextCursor);
      const page3 = await store.listTasks('lister', 2, page2.nextCursor);
      expect([...page1.tasks, ...page2.tasks, ...page3.tasks].map((t) => t.id)).toEqual([...ids].reverse());
      expect(page3.nextCursor).toBeUndefined();
      expect((await store.getTasksByIds([ids[0]!, 'missing', ids[2]!])).map((t) => t.id)).toEqual([ids[0], ids[2]]);
    });
  });
});
