import { describe, expect, it, vi } from 'vitest';
import { ProviderFailure, type StepSpec } from '@research-service/shared';
import { Crash, faultOnce } from './faults.ts';
import { createMemoryLedger, createInMemoryRunStep, stepStateFrom } from './memory-ledger.ts';
import type { Clock } from './pacer.ts';
import { recordReceipt } from './metering.ts';
import { createRunStep } from './run-step.ts';
import { startCheck } from './budget.ts';
import { stopReasonOf } from './stop-reason.ts';
import { PipelineStop } from '@research-service/shared';

const instantClock = (): Clock & { waits: number[] } => {
  const waits: number[] = [];
  return { waits, now: () => Date.now(), sleep: async (ms) => void waits.push(ms) };
};
const never = new AbortController().signal;

function search(key: string, worstCaseUsd: number, run: StepSpec<unknown>['run'], extra: Partial<StepSpec<unknown>> = {}): StepSpec<unknown> {
  return { key, kind: 'valyu', worstCaseUsd, run, ...extra };
}
const costs = (usd: number, value: unknown = { results: ['r'] }) => vi.fn(async () => ({ value, costUsd: usd }));
const timeout = () => new ProviderFailure('valyu', 'timeout', true, 1);

describe('runStep', () => {
  it('runs a step once, then replays it from the ledger', async () => {
    const { runStep, ledger } = createInMemoryRunStep({ capUsd: 1 });
    const run = costs(0.01, { n: 1, dropped: undefined });
    const first = await runStep(search('search-1-00', 0.05, run));
    const again = await runStep(search('search-1-00', 0.05, run));
    expect(run).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ status: 'done', value: { n: 1 }, replayed: false });
    expect(again).toEqual({ status: 'done', value: { n: 1 }, replayed: true });
    expect(ledger.state()).toMatchObject({ spentUsd: 0.01, reservedUsd: 0, paidSteps: 1 });
    expect(ledger.costByKind.valyuUsd).toBe(0.01);
  });

  it('skips a step whose worst case does not fit the cap, without running it', async () => {
    const { runStep } = createInMemoryRunStep({ capUsd: 0.04 });
    const run = costs(0.01);
    expect(await runStep(search('search-1-00', 0.05, run))).toEqual({ status: 'skipped', reason: 'cap' });
    expect(run).not.toHaveBeenCalled();
  });

  it('keeps the writer\'s money and steps from research', async () => {
    const { runStep } = createInMemoryRunStep({ capUsd: 0.4, writerReserveUsd: 0.3, maxSteps: 3, writerSteps: 2 });
    expect(await runStep(search('search-1-00', 0.15, costs(0.01)))).toEqual({ status: 'skipped', reason: 'cap' });
    expect((await runStep(search('search-1-01', 0.05, costs(0.01)))).status).toBe('done');
    // 1 of 3 paid steps used and 2 kept back for the writer: no more research steps.
    expect(await runStep(search('search-1-02', 0.01, costs(0.01)))).toEqual({ status: 'skipped', reason: 'step_limit' });
    const write = await runStep({ key: 'write-1-00', kind: 'model', worstCaseUsd: 0.3, fromWriterReserve: true, run: costs(0.1) });
    expect(write.status).toBe('done');
  });

  it('skips optional steps once spent reaches 80% of the cap, but still runs required ones', async () => {
    const { runStep, wrapUpReached } = createInMemoryRunStep({ capUsd: 0.1 });
    await runStep(search('search-1-00', 0.09, costs(0.085)));
    expect(wrapUpReached()).toBe(true);
    expect(await runStep(search('search-1-01', 0.001, costs(0.001), { optional: true }))).toEqual({ status: 'skipped', reason: 'wrap_up' });
    expect((await runStep(search('search-1-02', 0.001, costs(0.001)))).status).toBe('done');
  });

  it('measures the 80% point against research\'s share, not the whole cap', async () => {
    // Cap 0.4, writer 0.2, compute 0.0126: research's share is 0.1874, so 80% is about 0.15.
    const { runStep, wrapUpReached } = createInMemoryRunStep({ capUsd: 0.4, writerReserveUsd: 0.2, computeReserveUsd: 0.0126 });
    await runStep(search('search-1-00', 0.05, costs(0.05)));
    await runStep(search('search-1-01', 0.05, costs(0.05)));
    expect(wrapUpReached()).toBe(false);
    await runStep(search('search-1-02', 0.05, costs(0.05)));
    expect(wrapUpReached()).toBe(true);
    expect(await runStep(search('search-1-03', 0.01, costs(0.01), { optional: true }))).toEqual({ status: 'skipped', reason: 'wrap_up' });
  });

  it('retries a timeout under a fresh reservation and counts the lost attempt at its worst case', async () => {
    const clock = instantClock();
    const ledger = createMemoryLedger({ capUsd: 1 });
    const runStep = createRunStep({ ledger, owner: 'g1', signal: never, clock });
    const run = vi.fn().mockRejectedValueOnce(timeout()).mockResolvedValueOnce({ value: 'ok', costUsd: 0.02 });
    expect(await runStep(search('search-1-00', 0.05, run))).toMatchObject({ status: 'done', value: 'ok' });
    expect(run).toHaveBeenCalledTimes(2);
    expect(clock.waits).toEqual([1000]);
    expect(ledger.state()).toMatchObject({ spentUsd: 0.02, possiblyChargedUsd: 0.05, reservedUsd: 0, paidSteps: 2 });
  });

  it('keeps every attempt\'s receipt on the step, and the reservation beside the charge', async () => {
    const ledger = createMemoryLedger({ capUsd: 1 });
    const runStep = createRunStep({ ledger, owner: 'g1', signal: never, clock: instantClock() });
    let call = 0;
    const run = async () => {
      call++;
      if (call === 1) {
        recordReceipt({ provider: 'anthropic', requestId: 'req_1', ms: 5, attempts: 1, outcome: 'failed' });
        throw timeout();
      }
      recordReceipt({ provider: 'valyu', id: 'tx_2', costUsd: 0.02, ms: 5, attempts: 1, outcome: 'ok' });
      return { value: 'ok', costUsd: 0.02 };
    };
    await runStep(search('search-1-00', 0.05, run));
    const step = await ledger.read('search-1-00');
    expect(step).toMatchObject({ status: 'done', attempt: 2, reservationUsd: 0.05, costUsd: 0.02 });
    expect(step!.receipts!.map((r) => r.id ?? r.requestId)).toEqual(['req_1', 'tx_2']);
  });

  it('runs a paid step marked outside the paid-call limit when the limit is used up, and still charges its money', async () => {
    const { runStep, ledger } = createInMemoryRunStep({ capUsd: 0.4, maxSteps: 2, writerSteps: 0 });
    expect((await runStep(search('search-1-00', 0.01, costs(0.01)))).status).toBe('done');
    const kind = await runStep({ key: 'domain-1-00', kind: 'model', worstCaseUsd: 0.001, countsTowardStepLimit: false, run: costs(0.0003, { kind: 'clinical' }) });
    expect(kind.status).toBe('done');
    // Still one paid call counted, so the second counted call fits and a third does not.
    expect(ledger.state()).toMatchObject({ paidSteps: 1 });
    expect(ledger.state().spentUsd).toBeCloseTo(0.0103, 9);
    expect((await runStep(search('search-1-01', 0.01, costs(0.01)))).status).toBe('done');
    expect(await runStep(search('search-1-02', 0.01, costs(0.01)))).toEqual({ status: 'skipped', reason: 'step_limit' });
  });

  it('holds an uncounted step to the cap like any other', async () => {
    const { runStep } = createInMemoryRunStep({ capUsd: 0.04 });
    const run = costs(0.0003);
    expect(await runStep({ key: 'domain-1-00', kind: 'model', worstCaseUsd: 0.05, countsTowardStepLimit: false, run })).toEqual({ status: 'skipped', reason: 'cap' });
    expect(run).not.toHaveBeenCalled();
  });

  it('reports each step\'s record without running it: done, failed, pending, or never begun', async () => {
    const ledger = createMemoryLedger({ capUsd: 1 });
    const runStep = createRunStep({ ledger, owner: 'g1', signal: never, clock: instantClock() });
    const state = stepStateFrom(ledger);
    await runStep(search('search-1-00', 0.01, costs(0.01)));
    await expect(runStep(search('search-1-01', 0.01, vi.fn().mockRejectedValue(new ProviderFailure('valyu', 'rejected', false, 1, 400))))).rejects.toThrow();
    await ledger.begin({ key: 'plan-1-00', kind: 'model', owner: 'g0', reserveUsd: 0.01, optional: false, fromWriterReserve: false });
    expect(await Promise.all(['search-1-00', 'search-1-01', 'plan-1-00', 'domain-1-00'].map(state))).toEqual(['done', 'failed', 'pending', undefined]);
  });

  it('fails after three attempts, saves the failure, and a replay rethrows it without calling again', async () => {
    const ledger = createMemoryLedger({ capUsd: 1 });
    const runStep = createRunStep({ ledger, owner: 'g1', signal: never, clock: instantClock() });
    const run = vi.fn().mockRejectedValue(new ProviderFailure('valyu', 'server', true, 1, 503));
    await expect(runStep(search('search-1-00', 0.05, run))).rejects.toMatchObject({ kind: 'server', httpStatus: 503 });
    expect(run).toHaveBeenCalledTimes(3);
    expect(ledger.state().possiblyChargedUsd).toBeCloseTo(0.15);
    await expect(runStep(search('search-1-00', 0.05, run))).rejects.toMatchObject({ kind: 'server' });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does not retry a rejected request, and counts nothing for it', async () => {
    const { runStep, ledger } = createInMemoryRunStep({ capUsd: 1 });
    const run = vi.fn().mockRejectedValue(new ProviderFailure('valyu', 'rejected', false, 1, 400));
    await expect(runStep(search('search-1-00', 0.05, run))).rejects.toMatchObject({ kind: 'rejected' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(ledger.state()).toMatchObject({ possiblyChargedUsd: 0, reservedUsd: 0 });
  });

  it('stops retrying when the budget cannot cover another attempt', async () => {
    const ledger = createMemoryLedger({ capUsd: 0.06 });
    const runStep = createRunStep({ ledger, owner: 'g1', signal: never, clock: instantClock() });
    const run = vi.fn().mockRejectedValue(timeout());
    await expect(runStep(search('search-1-00', 0.05, run))).rejects.toMatchObject({ kind: 'timeout' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(ledger.state().possiblyChargedUsd).toBe(0.05);
    expect((await ledger.read('search-1-00'))?.status).toBe('failed');
  });

  it('after a crash between the paid call and the ledger write, the next attempt counts it and runs once more', async () => {
    const ledger = createMemoryLedger({ capUsd: 1 });
    const faults = faultOnce('afterPaidCall');
    const run = costs(0.02);
    const firstWorker = createRunStep({ ledger, owner: 'g1', signal: never, faults });
    await expect(firstWorker(search('search-1-00', 0.05, run))).rejects.toBeInstanceOf(Crash);
    expect(faults.fired).toEqual(['afterPaidCall:search-1-00']);

    const secondWorker = createRunStep({ ledger, owner: 'g2', signal: never, faults });
    expect((await secondWorker(search('search-1-00', 0.05, run))).status).toBe('done');
    expect(run).toHaveBeenCalledTimes(2);
    expect(ledger.state()).toMatchObject({ spentUsd: 0.02, possiblyChargedUsd: 0.05, reservedUsd: 0 });
  });

  it('after a crash just after the ledger write, the next attempt replays the step and pays nothing more', async () => {
    const ledger = createMemoryLedger({ capUsd: 1 });
    const faults = faultOnce('afterLedgerCommit');
    const run = costs(0.02);
    await expect(createRunStep({ ledger, owner: 'g1', signal: never, faults })(search('search-1-00', 0.05, run))).rejects.toBeInstanceOf(Crash);
    const replay = await createRunStep({ ledger, owner: 'g2', signal: never, faults })(search('search-1-00', 0.05, run));
    expect(replay).toMatchObject({ status: 'done', replayed: true });
    expect(run).toHaveBeenCalledTimes(1);
    expect(ledger.state()).toMatchObject({ spentUsd: 0.02, possiblyChargedUsd: 0 });
  });

  it('leaves the step pending when the task is aborted, and does not start new steps', async () => {
    const abort = new AbortController();
    const { runStep, ledger } = createInMemoryRunStep({ capUsd: 1, signal: abort.signal });
    const run = vi.fn(async () => {
      abort.abort(new Error('lease lost'));
      throw new Error('lease lost');
    });
    await expect(runStep(search('search-1-00', 0.05, run))).rejects.toThrow('lease lost');
    expect((await ledger.read('search-1-00'))?.status).toBe('pending');
    await expect(runStep(search('search-1-01', 0.05, costs(0.01)))).rejects.toThrow('lease lost');
  });

  it('saves code steps too, so their output is replayed, at no cost', async () => {
    const { runStep, ledger } = createInMemoryRunStep({ capUsd: 0.01, maxSteps: 2 });
    const select = vi.fn(async () => ({ value: { sources: ['S1'] }, costUsd: 0 }));
    await runStep({ key: 'select-1-00', kind: 'code', worstCaseUsd: 0, run: select });
    await runStep({ key: 'select-1-00', kind: 'code', worstCaseUsd: 0, run: select });
    expect(select).toHaveBeenCalledTimes(1);
    expect(ledger.state()).toMatchObject({ paidSteps: 0, spentUsd: 0 });
  });
});

describe('stopReasonOf and startCheck', () => {
  it.each([
    [new ProviderFailure('valyu', 'rejected', false, 1, 400), 'provider_rejected'],
    [new ProviderFailure('valyu', 'out_of_credit', false, 1, 402), 'out_of_credit'],
    [new ProviderFailure('model', 'server', true, 3, 503), 'provider_error'],
    [new ProviderFailure('valyu', 'timeout', true, 3), 'provider_error'],
    [new ProviderFailure('valyu', 'rate_limited', false, 3, 429), 'provider_error'],
    [new PipelineStop('no_sources'), 'no_sources'],
    [new PipelineStop('invalid_output', 'plan-1-00'), 'invalid_output'],
    [new ProviderFailure('model', 'refused', false, 1, 200, 'refusal', 0.001), 'model_refused'],
    [new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.001), 'invalid_output'],
    [new Error('bug'), 'internal'],
  ] as const)('%s → %s', (error, reason) => {
    expect(stopReasonOf(error)).toBe(reason);
  });

  it('refuses to start a task whose cap cannot cover planner, writer and compute', () => {
    expect(startCheck({ capUsd: 0.4, plannerWorstUsd: 0.02, writerReserveUsd: 0.1, computeReserveUsd: 0.0126 })).toBe(true);
    expect(startCheck({ capUsd: 0.1, plannerWorstUsd: 0.02, writerReserveUsd: 0.1, computeReserveUsd: 0.0126 })).toBe(false);
  });

describe('a call that costs more than it reserved', () => {
  it('is counted in full, marked on its step and in the budget, and stops optional spending', async () => {
    const { runStep, ledger, wrapUpReached } = createInMemoryRunStep({ capUsd: 1 });
    await runStep({ key: 'search-a', kind: 'valyu', worstCaseUsd: 0.05, run: async () => ({ value: 'ok', costUsd: 0.02 }) });
    expect(ledger.state().overChargeUsd).toBeUndefined();
    expect(wrapUpReached()).toBe(false);

    await runStep({ key: 'search-b', kind: 'valyu', worstCaseUsd: 0.05, run: async () => ({ value: 'ok', costUsd: 0.08 }) });
    expect(ledger.state()).toMatchObject({ spentUsd: 0.1 });
    expect(ledger.state().overChargeUsd).toBeCloseTo(0.03, 12);
    expect((await ledger.read('search-b'))?.overChargeUsd).toBeCloseTo(0.03, 12);
    expect((await ledger.read('search-a'))?.overChargeUsd).toBeUndefined();
    expect(wrapUpReached()).toBe(true);

    // Far below 80% of research's share, an optional step is still refused; a required one still runs.
    const optional = await runStep({ key: 'search-c', kind: 'valyu', worstCaseUsd: 0.01, optional: true, run: async () => ({ value: 'ok', costUsd: 0.01 }) });
    expect(optional).toMatchObject({ status: 'skipped', reason: 'wrap_up' });
    const required = await runStep({ key: 'search-d', kind: 'valyu', worstCaseUsd: 0.01, run: async () => ({ value: 'ok', costUsd: 0.01 }) });
    expect(required).toMatchObject({ status: 'done' });
  });

  it('counts a billed failure above its reservation the same way', async () => {
    const { runStep, ledger } = createInMemoryRunStep({ capUsd: 1 });
    await expect(
      runStep({ key: 'write', kind: 'model', worstCaseUsd: 0.01, run: async () => { throw new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.015); } }),
    ).rejects.toThrow();
    expect(ledger.state().overChargeUsd).toBeCloseTo(0.005, 12);
    expect((await ledger.read('write'))?.overChargeUsd).toBeCloseTo(0.005, 12);
  });
});

});
