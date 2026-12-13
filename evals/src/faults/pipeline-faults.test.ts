// Fault rows that the pipeline produces on its own, run through the providers package's real Valyu client against its fake
// Valyu server and a scripted model. Each test first proves its fault fired, then checks the outcome.
// A failed run is turned into its StopReason by the providers package's own mapping (stopReasonOf), so these tests check the
// reason the task would end with, not a copy of the rule.
import { createValyuClient, researchShareUsd, reserve, startCheck, stopReasonOf, wrapUpReached, type Clock } from '@research-service/providers';
import { startFakeValyu, type FakeValyu, type FakeValyuFault } from '@research-service/providers/testing';
import { runPipelineInMemory, runRetrieval } from '@research-service/research/evals';
import { PipelineStop } from '@research-service/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Slowest evals tests take up to 1.5 s alone; a busy PC can make that several times longer. The 5 s default
// would make the deploy gate depend on machine speed, so this file allows 60 s (a hang still fails).
vi.setConfig({ testTimeout: 60_000 });
import { isFollowUp, isKind, isWriter, PLAN, pipelineModel, QUESTION, schemaHas } from '../testing/pipeline-model.ts';
import { assertFired, FAULT_ROWS, FaultNotFired } from './table.ts';

const instant: Clock = { now: () => Date.now(), sleep: async () => {} };
const model = pipelineModel;

let fake: FakeValyu | undefined;
afterEach(async () => { await fake?.close(); fake = undefined; });

async function run(opts: {
  faults?: (call: { index: number; query: string }) => FakeValyuFault | undefined;
  fixtures?: { query: string; body: Record<string, unknown> }[];
  model?: ReturnType<typeof model>;
  capUsd?: number;
  maxSteps?: number;
  arm?: 'off' | 'on';
  timeoutMs?: number;
}) {
  fake = await startFakeValyu({ ...(opts.faults ? { faults: opts.faults } : {}), ...(opts.fixtures ? { fixtures: opts.fixtures } : {}) });
  const valyu = createValyuClient({ apiKey: 'test-key', baseUrl: fake.baseUrl, clock: instant, timeoutMs: opts.timeoutMs ?? 60_000 });
  const m = opts.model ?? model();
  try {
    const out = await runPipelineInMemory(QUESTION, {}, {
      arm: opts.arm ?? 'off', valyu, model: m, clock: instant, writerReserveUsd: 0.1,
      ...(opts.capUsd ? { capUsd: opts.capUsd } : {}), ...(opts.maxSteps ? { maxSteps: opts.maxSteps } : {}),
    });
    return { outcome: out.result.outcome as string, error: undefined, out, fake, model: m };
  } catch (error) {
    return { outcome: undefined, error, out: undefined, fake, model: m };
  }
}

const faultsFired = (f: FakeValyu, pred: (fault: FakeValyuFault) => boolean) => f.calls.filter((c) => c.fault && pred(c.fault)).length;
const row = (n: number) => FAULT_ROWS.find((r) => r.row === n)!;
const title = (n: number) => `row ${n}: ${row(n).fault} → ${row(n).expected}`;

describe('fault rows produced by the pipeline', () => {
  it(title(1), async () => {
    const r = await run({ faults: ({ index }) => (index === 0 ? { chargeThenDrop: true } : undefined) });
    assertFired(1, faultsFired(r.fake, (f) => !!f.chargeThenDrop), 'no response was dropped after a charge');
    expect(r.error).toBeUndefined();
    expect(r.outcome).toBe(row(1).expected);
    // The lost call is counted as possibly charged, at its worst case, not as free.
    expect(r.out!.ledger.state().possiblyChargedUsd).toBeGreaterThan(0);
  });

  it(title(7), async () => {
    const r = await run({ faults: ({ index }) => (index === 0 ? { status: 429, retryAfter: 0 } : undefined) });
    assertFired(7, faultsFired(r.fake, (f) => f.status === 429), 'no 429 was sent');
    expect(r.outcome).toBe(row(7).expected);
  });

  it(title(8), async () => {
    const r = await run({ faults: ({ query }) => (query === 'drug X randomised trial outcomes' ? { status: 500 } : undefined) });
    assertFired(8, faultsFired(r.fake, (f) => f.status === 500), 'no search failed');
    expect(r.outcome).toBe(row(8).expected);
    expect(r.out!.result.sources.length).toBeGreaterThan(0);
  });

  it(title(9), async () => {
    const r = await run({ faults: () => ({ status: 503 }) });
    assertFired(9, faultsFired(r.fake, (f) => f.status === 503), 'no 5xx was sent');
    expect(r.fake.calls.every((c) => c.fault?.status === 503)).toBe(true);
    expect(r.error).toMatchObject({ name: 'ProviderFailure', kind: 'server' });
    expect(stopReasonOf(r.error)).toBe(row(9).expected);
  });

  it(title(10), async () => {
    const r = await run({ model: model({ failAll: true }) });
    assertFired(10, r.model.failures.length, 'the model never failed');
    expect(r.model.failures.length).toBeGreaterThan(1); // retried before giving up
    expect(r.error).toMatchObject({ name: 'ProviderFailure', provider: 'model', kind: 'server' });
    expect(stopReasonOf(r.error)).toBe(row(10).expected);
  });

  it(title(11), async () => {
    const r = await run({ faults: () => ({ status: 400 }) });
    assertFired(11, faultsFired(r.fake, (f) => f.status === 400), 'no 400 was sent');
    expect(stopReasonOf(r.error)).toBe(row(11).expected);
    // A rejected request is never retried: one call per planned search.
    expect(new Set(r.fake.calls.map((c) => c.query)).size).toBe(r.fake.calls.length);
  });

  it(title(12), async () => {
    const r = await run({ faults: () => ({ status: 402, code: 'insufficient_credits' }) });
    assertFired(12, faultsFired(r.fake, (f) => f.status === 402), 'no 402 was sent');
    expect(stopReasonOf(r.error)).toBe(row(12).expected);
  });

  it(title(13), async () => {
    const r = await run({ model: model({ badWrites: 2 }) });
    expect(r.error).toBeInstanceOf(PipelineStop);
    assertFired(13, r.error instanceof PipelineStop && r.error.step === 'check-1-00', 'the writer was never rejected twice');
    expect(stopReasonOf(r.error)).toBe(row(13).expected);
  });

  // Row 15. Two searches (patents, trials) keep losing their answer after Valyu charged for them; each attempt counts as
  // possibly charged at its worst case, exactly as a timed-out one does (the client raises the same failure for both),
  // but with no timer, so the row does not depend on how busy the machine is. The cap is derived from a roomy run, not fixed: the research share is set just under possiblyCharged / 0.8,
  // so wrap-up must fire before the follow-up round, while the hard cap alone would still allow the gap check.
  // (A fixed $0.34 broke when commit 792c078 lowered each search's reservation: possibly charged fell from
  // $0.195 to $0.117, below 80% of the $0.24 share. Deriving the cap keeps the test about the rule, not the prices.)
  it(title(15), async () => {
    const plan = { ...PLAN, subQuestions: [...PLAN.subQuestions, { question: 'Patents', family: 'patents', queries: ['drug X patent'] }] };
    const drops = new Set(['drug X patent', 'drug X phase 3']);
    const faults = ({ query }: { query: string }) => (drops.has(query) ? { chargeThenDrop: true } : undefined);
    const retrieval = async (capUsd: number) => {
      fake = await startFakeValyu({ faults });
      const valyu = createValyuClient({ apiKey: 'k', baseUrl: fake.baseUrl, clock: instant, timeoutMs: 60_000 });
      const m = model({ plan });
      const out = await runRetrieval(QUESTION, {}, { arm: 'on', valyu, model: m, clock: instant, capUsd, writerReserveUsd: 0.1 });
      await fake.close(); fake = undefined;
      return { state: out.ledger.state(), gap: m.calls.find((c) => isFollowUp(c)), m };
    };
    const roomy = await retrieval(0.6); // the same run with room to spare: the gap check is asked, so we know its cost
    const gapWorstUsd = roomy.m.worstCaseUsd(roomy.gap!);
    // Only round-1 searches drop, so the roomy run's possibly-charged total is the one wrap-up sees.
    const reservesUsd = 0.6 - researchShareUsd(roomy.state); // writer reserve + compute reserve
    const capUsd = (0.99 * roomy.state.possiblyChargedUsd) / 0.8 + reservesUsd;
    const tight = await retrieval(capUsd);
    const capAllowsGap = reserve(tight.state, { reserveUsd: gapWorstUsd, optional: false, paid: true, fromWriterReserve: false }).ok;
    assertFired(15, wrapUpReached(tight.state) && !tight.gap && capAllowsGap, 'wrap-up did not stop the follow-up round, or the cap would have stopped it anyway');

    const r = await run({ arm: 'on', capUsd, model: model({ plan }), faults });
    expect(r.out!.result.outcome).toBe(row(15).expected);
    expect(r.out!.result.report.note).toBeTruthy();
  });

  it('near the hard cap: an optional search is refused for budget, and the report is written and marked partial', async () => {
    const full = await run({});
    const planned = full.fake.calls.length;
    await fake?.close(); fake = undefined;
    const r = await run({ capUsd: 0.12 });
    assertFired(15, r.fake.calls.length < planned, 'no search was refused');
    expect(r.out!.result.outcome).toBe('complete_partial');
    expect(r.out!.result.report.note).toMatch(/cap/);
  });

  it(title(16), async () => {
    const full = await run({});
    const planned = full.fake.calls.length;
    await fake?.close(); fake = undefined;
    const r = await run({ maxSteps: 5 });
    assertFired(16, r.fake.calls.length < planned, 'no search was refused for the step limit');
    expect(r.out!.result.outcome).toBe(row(16).expected);
    expect(r.out!.result.sources.length).toBeGreaterThan(0);
    expect(r.out!.result.report.note).toBeTruthy();
  });

  it(title(17), async () => {
    const r = await run({ maxSteps: 3 });
    assertFired(17, r.error instanceof PipelineStop && r.error.reason === 'step_limit', 'the step limit never stopped the task');
    expect(r.fake.calls).toHaveLength(0); // no search could run: no passages held
    expect(stopReasonOf(r.error)).toBe(row(17).expected);
  });

  it(title(20), async () => {
    const m = model({ refuseWriter: true });
    const r = await run({ model: m });
    assertFired(20, m.failures.filter((f) => f === 'refused').length, 'the model never refused');
    expect(r.error).toMatchObject({ name: 'ProviderFailure', provider: 'model', kind: 'refused' });
    expect(stopReasonOf(r.error)).toBe(row(20).expected);
  });

  it(title(19), async () => {
    const queries = PLAN.subQuestions.flatMap((s) => s.queries);
    const r = await run({ fixtures: queries.map((query) => ({ query, body: { results: [] } })) });
    assertFired(19, r.fake.calls.length > 0 && r.fake.calls.every((c) => queries.includes(c.query)), 'a search returned results');
    expect(r.error).toBeUndefined();
    expect(r.outcome).toBe(row(19).expected);
    // The report is written by code: the writer is never called, and no source is claimed.
    expect(r.model.calls.filter((c) => !schemaHas(c, 'subQuestions') && !isFollowUp(c) && !isKind(c))).toEqual([]);
    expect(r.out!.result.sources).toEqual([]);
    expect(r.out!.result.report.markdown.length).toBeGreaterThan(0);
  });

  it(title(23), async () => {
    const m = model({ cutOffWriter: true });
    const r = await run({ model: m });
    assertFired(23, m.failures.filter((f) => f === 'truncated').length, 'no writer answer was cut off');
    expect(r.error).toBeUndefined();
    expect(r.outcome).toBe(row(23).expected);
    // Asked twice: first at the default effort, then once at effort low; the report says it was the short re-ask.
    const writes = r.model.calls.filter((c) => isWriter(c));
    expect(writes).toHaveLength(2);
    expect(writes[0]!.thinkingLevel).toBeUndefined();
    expect(writes[1]!.thinkingLevel).toBe('low');
    expect(r.out!.result.report.writerFallback).toBe('effort_low');
  });

  it(title(24), async () => {
    const m = model({ cutOffReAsk: true });
    const r = await run({ model: m });
    assertFired(24, m.failures.filter((f) => f === 'truncated').length, 'the re-ask was never cut off');
    expect(r.error).toBeUndefined();
    expect(r.outcome).toBe(row(24).expected);
    // The first answer fitted and is kept, without its uncited sentence; the report says it is the first answer.
    expect(r.model.calls.filter((c) => isWriter(c))).toHaveLength(2);
    expect(r.out!.result.report.writerFallback).toBe('first_answer');
    expect(r.out!.result.sentences.length).toBeGreaterThan(0);
    expect(r.out!.result.sentences.every((s) => s.passageIds.length > 0)).toBe(true);
  });

  it(title(22), async () => {
    const queries = PLAN.subQuestions.flatMap((s) => s.queries);
    const r = await run({
      fixtures: queries.map((query) => ({ query, body: { results: [] } })),
      faults: ({ query }) => (query === queries[0] ? { status: 500 } : undefined),
    });
    assertFired(22, faultsFired(r.fake, (f) => f.status === 500), 'no search failed');
    expect(stopReasonOf(r.error)).toBe(row(22).expected);
  });
});

// Row 14's rule, at the function the worker calls before any paid step. The whole row (0 paid calls, through the
// queue and worker) waits for the worker handler.
describe('row 14, the start check', () => {
  it('refuses a cap below planner + writer + compute, and allows one that covers them', () => {
    const need = { plannerWorstUsd: 0.016, writerReserveUsd: 0.07, computeReserveUsd: 0.005 };
    expect(startCheck({ capUsd: 0.09, ...need })).toBe(false);
    expect(startCheck({ capUsd: 0.091, ...need })).toBe(true);
  });
});

describe('a fault that never fired', () => {
  it('fails the test instead of passing it', async () => {
    // The 429 is aimed at a query the plan never sends, so the run completes without it.
    const r = await run({ faults: ({ query }) => (query === 'a query nobody sends' ? { status: 429 } : undefined) });
    expect(r.outcome).toBe('complete');
    expect(() => assertFired(7, faultsFired(r.fake, (f) => f.status === 429), 'no 429 was sent')).toThrow(FaultNotFired);
  });
});

describe('the table', () => {
  it('numbers its rows 1 to n with no gap, each with one expected outcome', () => {
    expect(FAULT_ROWS.map((r) => r.row)).toEqual(Array.from({ length: FAULT_ROWS.length }, (_, i) => i + 1));
    for (const r of FAULT_ROWS) expect(r.expected).toMatch(/^[a-z_]+$/);
  });
});
