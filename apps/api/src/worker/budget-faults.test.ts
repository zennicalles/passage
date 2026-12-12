// The budget rule under random faults: 20 seeded runs, each a task with six parallel searches and a writer, on a
// cap tight enough that the faults decide what fits. Whatever happens, every run must end final and valid, the cost
// it counts must stay inside its cap, and Valyu must never have charged more than the task counted.
// On the emulator: `pnpm test:store`.
import { randomUUID } from 'node:crypto';
import { Firestore } from '@google-cloud/firestore';
import { afterEach, describe, expect, it } from 'vitest';
import { createPacer, createValyuClient, type Clock } from '@research-service/providers';
import { createScriptedModel, startFakeValyu, type FakeValyu, type FakeValyuFault } from '@research-service/providers/testing';
import { PipelineStop, ProviderFailure, TaskView, type RunPipeline, type ValyuSearchOptions } from '@research-service/shared';
import { DEFAULT_STORE_CONFIG, createStore } from '../store/store.ts';
import { plannerWorstUsd, runTask, writerReserveUsd, type WorkerDeps } from './run-task.ts';
import { limits, writeRequest } from './stub-pipeline.ts';

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const searchOptions: ValyuSearchOptions = { includedSources: ['valyu/clinical-trials'], maxNumResults: 3, responseLength: 4000 };

/** Six optional searches at once, then the writer from its reserve: the pipeline's money shape. */
const fanOutPipeline: RunPipeline = async (ctx) => {
  const searches = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      ctx.runStep({
        key: `search-1-0${i}`,
        kind: 'valyu',
        optional: true,
        worstCaseUsd: ctx.valyu.worstCaseUsd(searchOptions),
        run: async (signal) => {
          const r = await ctx.valyu.search(`query ${i}`, searchOptions, signal);
          return { value: r.results.length, costUsd: r.costUsd };
        },
      }).catch((error: unknown) => {
        // A search that keeps failing is dropped, as the real pipeline does; the task goes on with the rest.
        if (error instanceof ProviderFailure) return { status: 'failed' as const };
        throw error;
      }),
    ),
  );
  const found = searches.filter((s) => s.status === 'done').length;
  if (found === 0) throw new PipelineStop('no_sources');
  const write = await ctx.runStep({
    key: 'write-1-00',
    kind: 'model',
    fromWriterReserve: true,
    worstCaseUsd: ctx.model.worstCaseUsd(writeRequest),
    run: async (signal) => {
      const r = await ctx.model.generate(writeRequest, signal);
      return { value: r.text, costUsd: r.costUsd };
    },
  });
  if (write.status !== 'done') throw new Error('writer skipped');
  return {
    outcome: found < 6 ? 'complete_partial' : 'complete',
    report: { markdown: `${String(write.value)} (${found} searches)`, citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [] },
    sources: [],
    sentences: [],
    headings: [],
  };
};

/** A small seeded generator, so a failing run can be replayed by its seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** What the faults did across all seeds: a fault test whose faults never fired proves nothing. */
const seen = { possiblyCharged: 0, partial: 0, failed: 0, lostPaidAnswers: 0 };

let fakes: FakeValyu[] = [];
afterEach(async () => {
  await Promise.all(fakes.map((f) => f.close()));
  fakes = [];
});

describe.skipIf(!emulator)('budget under random faults', { timeout: 120_000 }, () => {
  it.each(Array.from({ length: 20 }, (_, i) => i + 1))('seed %i: ends final, inside the cap, and never charged more than it counted', async (seed) => {
    const random = rng(seed);
    const clock: Clock = { now: Date.now, sleep: async () => {} };
    const model = createScriptedModel(() => {
      const roll = random();
      if (roll < 0.15) return { failure: new ProviderFailure('model', 'server', true, 1, 500) };
      if (roll < 0.25) return { failure: new ProviderFailure('model', 'timeout', true, 1) };
      return { text: 'The report' };
    });
    const valyuFault = (): FakeValyuFault | undefined => {
      const roll = random();
      if (roll < 0.15) return { status: 500 };
      if (roll < 0.3) return { chargeThenDrop: true };
      if (roll < 0.4) return { delayMs: 600 }; // past the client's 300 ms timeout: charged, answer never read
      if (roll < 0.5) return { status: 429, retryAfter: 0 };
      return undefined;
    };
    const fake = await startFakeValyu({ faults: valyuFault });
    fakes.push(fake);
    const valyu = createValyuClient({ apiKey: 'test', baseUrl: fake.baseUrl, clock, pacer: createPacer(0, clock), timeoutMs: 300 });

    // A cap with room for the reserves and about three searches' worst case: faults decide what fits.
    const searchWorst = valyu.worstCaseUsd(searchOptions);
    const computeReserveUsd = DEFAULT_STORE_CONFIG.computeReserveUsd;
    const capUsd = plannerWorstUsd(model, limits) + writerReserveUsd(model, limits) + computeReserveUsd + 3 * searchWorst;
    const db = new Firestore({ projectId: `test-${randomUUID()}`, ignoreUndefinedProperties: true });
    const store = createStore(db, { ...DEFAULT_STORE_CONFIG, taskCapUsd: capUsd, writerReserveUsd: writerReserveUsd(model, limits), leaseMs: 60_000 });
    const created = await store.createTask({ clientId: 'faults', idempotencyKey: randomUUID(), question: `Random faults, seed ${seed}` });
    if (created.kind !== 'created') throw new Error(created.kind);
    const deps: WorkerDeps = { db, store, valyu, model, runPipeline: fanOutPipeline, limits, config: { heartbeatMs: 5_000, maxRuntimeMs: 60_000, followUpArm: 'off' }, clock };

    const answer = await runTask(deps, created.task.id);
    expect(answer.status).toBe(200);
    const view = (await store.getTask(created.task.id))!;
    expect(TaskView.safeParse(view).success).toBe(true);
    expect(['completed', 'failed']).toContain(view.status);

    const counted = view.cost.spentUsd + view.cost.possiblyChargedUsd;
    // Inside the cap. (Compute is counted from real worker time here, well under its reserve.)
    expect(counted).toBeLessThanOrEqual(capUsd + 1e-9);
    // Valyu never charged more than the task counted for Valyu, known plus possibly charged.
    expect(fake.totalChargedUsd()).toBeLessThanOrEqual(view.cost.byKind.valyuUsd + view.cost.possiblyChargedUsd + 1e-9);
    // The day got its reservation back.
    expect(view.cost.reservedUsd).toBe(0);

    if (view.cost.possiblyChargedUsd > 0) seen.possiblyCharged++;
    if (view.outcome === 'complete_partial') seen.partial++;
    if (view.status === 'failed') seen.failed++;
    seen.lostPaidAnswers += fake.calls.filter((c) => c.fault?.chargeThenDrop || c.fault?.delayMs).length;
  });

  it('the faults really fired across the seeds', () => {
    process.stdout.write(`budget faults across 20 seeds: ${JSON.stringify(seen)}\n`);
    expect(seen.possiblyCharged).toBeGreaterThan(0);
    expect(seen.partial).toBeGreaterThan(0);
    expect(seen.lostPaidAnswers).toBeGreaterThan(0);
  });
});
