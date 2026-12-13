// The step ledger in memory: for tests, the evals and runRetrieval in packages/research. Same rules as the Firestore one,
// because both call the pure functions in budget.ts. It does not survive a restart; that is the Firestore one's job.
import type { RunStep, StepState } from '@research-service/shared';
import { overChargeOf, release, reserve, settle, wrapUpReached, type BudgetState } from './budget.ts';
import type { Faults } from './faults.ts';
import { metered, type LedgerStep, type StepLedger } from './ledger.ts';
import type { Clock } from './pacer.ts';
import { createRunStep } from './run-step.ts';

export interface MemoryLedgerConfig {
  capUsd: number;
  writerReserveUsd?: number;
  computeReserveUsd?: number;
  maxSteps?: number;
  /** Writer attempts kept back from maxSteps: the report and one re-ask. */
  writerSteps?: number;
}

export interface MemoryLedger extends StepLedger {
  steps: Map<string, LedgerStep>;
  costByKind: { valyuUsd: number; modelUsd: number };
  state(): BudgetState;
}

export function createMemoryLedger(config: MemoryLedgerConfig): MemoryLedger {
  let budget: BudgetState = {
    capUsd: config.capUsd,
    spentUsd: 0,
    possiblyChargedUsd: 0,
    reservedUsd: 0,
    writerReserveLeftUsd: config.writerReserveUsd ?? 0,
    computeReserveUsd: config.computeReserveUsd ?? 0,
    paidSteps: 0,
    maxSteps: config.maxSteps ?? 30,
    writerStepsLeft: config.writerSteps ?? 2,
  };
  const steps = new Map<string, LedgerStep>();
  const costByKind = { valyuUsd: 0, modelUsd: 0 };

  const step = (key: string) => {
    const s = steps.get(key);
    if (!s) throw new Error(`ledger has no step ${key}`);
    return s;
  };

  return {
    steps,
    costByKind,
    state: () => ({ ...budget }),
    budget: async () => ({ ...budget }),
    read: async (key) => {
      const s = steps.get(key);
      return s ? { ...s } : undefined;
    },
    abandon: async (key) => {
      const s = step(key);
      if (s.status !== 'pending') return;
      budget = release(budget, s.reservedUsd, true);
      s.reservedUsd = 0;
    },
    begin: async ({ key, kind, owner, reserveUsd, optional, fromWriterReserve, countsTowardStepLimit }) => {
      const result = reserve(budget, { reserveUsd, optional, fromWriterReserve, paid: kind !== 'code', countsTowardStepLimit });
      if (!result.ok) return { started: false, reason: result.reason };
      budget = result.state;
      const previous = steps.get(key);
      steps.set(key, { key, kind, status: 'pending', owner, attempt: (previous?.attempt ?? 0) + 1, reservedUsd: reserveUsd, reservationUsd: reserveUsd, ...(previous?.receipts ? { receipts: previous.receipts } : {}) });
      return { started: true };
    },
    finish: async (key, _owner, value, costUsd, meter) => {
      const s = step(key);
      const over = overChargeOf(s.reservedUsd, costUsd);
      budget = settle(budget, s.reservedUsd, costUsd);
      if (s.kind === 'valyu') costByKind.valyuUsd += costUsd;
      if (s.kind === 'model') costByKind.modelUsd += costUsd;
      Object.assign(s, { status: 'done', reservedUsd: 0, value, costUsd, ...(over > 0 ? { overChargeUsd: over } : {}), ...metered(s, meter) });
    },
    attemptFailed: async (key, _owner, possiblyCharged, meter) => {
      const s = step(key);
      Object.assign(s, metered(s, meter && { lines: [], receipts: meter.receipts }));
      budget = release(budget, s.reservedUsd, possiblyCharged);
      s.reservedUsd = 0;
    },
    fail: async (key, _owner, failure, meter) => {
      const s = step(key);
      // A failed call with a known charge is settled at that cost, like a finished one.
      if (failure.costUsd !== undefined) {
        const over = overChargeOf(s.reservedUsd, failure.costUsd);
        if (over > 0) s.overChargeUsd = over;
        budget = settle(budget, s.reservedUsd, failure.costUsd);
        if (s.kind === 'valyu') costByKind.valyuUsd += failure.costUsd;
        if (s.kind === 'model') costByKind.modelUsd += failure.costUsd;
      } else {
        budget = release(budget, s.reservedUsd, failure.possiblyCharged);
      }
      Object.assign(s, { status: 'failed', reservedUsd: 0, failure, ...metered(s, meter) });
    },
  };
}

/** runStep without Firestore, for the evals and runRetrieval in packages/research. Same budget and retry rules as the worker. */
export function createInMemoryRunStep(
  config: MemoryLedgerConfig & { signal?: AbortSignal; clock?: Clock; faults?: Faults; owner?: string },
): { runStep: RunStep; ledger: MemoryLedger; wrapUpReached: () => boolean; stepState: (key: string) => Promise<StepState | undefined> } {
  const ledger = createMemoryLedger(config);
  const runStep = createRunStep({
    ledger,
    owner: config.owner ?? 'in-memory',
    signal: config.signal ?? new AbortController().signal,
    ...(config.clock ? { clock: config.clock } : {}),
    ...(config.faults ? { faults: config.faults } : {}),
  });
  return { runStep, ledger, wrapUpReached: () => wrapUpReached(ledger.state()), stepState: stepStateFrom(ledger) };
}

/** PipelineContext.stepState over any ledger: a step's status, or undefined if it never began. */
export function stepStateFrom(ledger: Pick<StepLedger, 'read'>): (key: string) => Promise<StepState | undefined> {
  return async (key) => (await ledger.read(key))?.status;
}
