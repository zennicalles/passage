// How Firestore behaves when transactions fight over one document, measured on the emulator (`pnpm test:store`).
// Written to find why a task's writes stalled when the evals package's runs shared an emulator with the store tests.
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { describe, expect, it } from 'vitest';
import { createRunStep } from '@research-service/providers';
import { createFirestoreLedger } from './ledger.ts';
import { DEFAULT_STORE_CONFIG, createStore } from './store.ts';
import { takeTxStats, transaction, watchTxStats } from './tx.ts';

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const never = new AbortController().signal;
const db = () => new Firestore({ projectId: `test-${randomUUID()}`, ignoreUndefinedProperties: true });

/** n transactions at once, each reading one document and then writing it: the shape of concurrent claims. */
async function readThenWrite(n: number) {
  const d = db();
  const ref = d.collection('c').doc('x');
  await ref.set({ n: 0 });
  watchTxStats('probe');
  const started = Date.now();
  await Promise.all(Array.from({ length: n }, () => transaction(d, 'probe', async (tx) => {
    const v = (await tx.get(ref)).data()!.n as number;
    tx.update(ref, { n: v + 1 });
  })));
  const stats = takeTxStats('probe')!;
  return { ms: Date.now() - started, final: (await ref.get()).data()!.n as number, ...stats };
}

describe.skipIf(!emulator)('contention on one document', { timeout: 120_000 }, () => {
  it('read-then-write transactions on one document: every one lands; report time and retries', async () => {
    for (const n of [2, 4, 8]) {
      const r = await readThenWrite(n);
      process.stdout.write(`contention: ${n} at once on one doc -> ${r.ms} ms, retries ${r.retries}, max attempts ${r.maxAttempts}\n`);
      expect(r.final).toBe(n);
    }
  });

  it('a transaction in another project is not held up by contention elsewhere', async () => {
    const busy = readThenWrite(8);
    const d = db();
    const ref = d.collection('c').doc('y');
    const started = Date.now();
    await transaction(d, 'other', async (tx) => {
      await tx.get(ref);
      tx.set(ref, { ok: true });
    });
    const otherMs = Date.now() - started;
    const r = await busy;
    process.stdout.write(`contention: another project's transaction took ${otherMs} ms while 8 fought for ${r.ms} ms\n`);
    // Relative, not a fixed number of seconds: on a loaded machine both get slower, but an isolated transaction
    // still finishes well before eight that fight over one document.
    expect(otherMs).toBeLessThan(r.ms);
  });

  it('a task\'s six-search fan-out stays fast while a second task fans out and the api creates and polls', async () => {
    const d = db();
    const store = createStore(d, { ...DEFAULT_STORE_CONFIG, writerReserveUsd: 0.01, maxRunningPerClient: 50, dailyCapUsd: 100 });
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const created = await store.createTask({ clientId: 'web:same-browser', idempotencyKey: randomUUID(), question: 'Contention check question' });
      if (created.kind !== 'created') throw new Error(created.kind);
      ids.push(created.task.id);
    }
    const fanOut = async (id: string) => {
      const claim = await store.claim(id);
      if (claim.kind !== 'claimed') throw new Error(claim.kind);
      watchTxStats(id);
      const runStep = createRunStep({ ledger: createFirestoreLedger(d, id, claim.generation), owner: '1', signal: never });
      const started = Date.now();
      await Promise.all(Array.from({ length: 6 }, (_, i) =>
        runStep({ key: `search-1-0${i}`, kind: 'valyu', worstCaseUsd: 0.005, optional: true, run: async () => ({ value: i, costUsd: 0.001 }) }),
      ));
      return Date.now() - started;
    };
    // The api, as another process would: new tasks for the same browser (its transaction queries that browser's
    // running tasks, so it reads both task documents) and polling reads.
    let apiBusy = true;
    const api = (async () => {
      let n = 0;
      while (apiBusy) {
        await store.createTask({ clientId: 'web:same-browser', idempotencyKey: randomUUID(), question: `Contention check ${n++}` });
        await Promise.all(ids.map((id) => store.getTask(id)));
      }
    })();
    const [a, b] = await Promise.all(ids.map(fanOut));
    apiBusy = false;
    await api;
    const stats = ids.map((id) => takeTxStats(id)!);
    process.stdout.write(`contention: fan-outs took ${a} ms and ${b} ms; retries ${stats.map((s) => s.retries).join(', ')}, slowest transaction ${Math.max(...stats.map((s) => s.slowestMs))} ms\n`);
    expect(Math.max(a!, b!)).toBeLessThan(10_000);
  });

  it("keeps no figures for a task nobody watches: the api's transactions leave nothing behind", async () => {
    const d = db();
    const store = createStore(d, { ...DEFAULT_STORE_CONFIG, writerReserveUsd: 0.01 });
    const created = await store.createTask({ clientId: 'web:tx-stats', idempotencyKey: randomUUID(), question: 'Transaction figures check' });
    if (created.kind !== 'created') throw new Error(created.kind);
    expect(takeTxStats(created.task.id)).toBeUndefined();
    // Watched (as the worker does for its attempt): counted, and taken once.
    watchTxStats(created.task.id);
    await store.claim(created.task.id);
    expect(takeTxStats(created.task.id)?.transactions).toBeGreaterThanOrEqual(1);
    expect(takeTxStats(created.task.id)).toBeUndefined();
  });
});
