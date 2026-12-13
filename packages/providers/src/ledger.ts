// Where runStep keeps each step and the task's budget. Two versions: in memory here (tests, evals, packages/research's
// runRetrieval) and Firestore in the worker. Each method is one atomic change.
import type { CostLine, FailureKind, SkipReason } from '@research-service/shared';
import type { ProviderReceipt, StepMeter } from './metering.ts';
import type { BudgetState } from './budget.ts';

export type StepKind = 'valyu' | 'model' | 'code';

/** A failure as saved, so a replayed step rethrows the same thing. */
export interface StoredFailure {
  provider: 'valyu' | 'model';
  kind: FailureKind;
  possiblyCharged: boolean;
  attempts: number;
  httpStatus?: number;
  code?: string;
  /** Known cost of a failed call that was billed anyway. */
  costUsd?: number;
}

export interface LedgerStep {
  key: string;
  kind: StepKind;
  status: 'pending' | 'done' | 'failed';
  /** Who wrote the pending record: a worker attempt's lease generation. */
  owner: string;
  /** Attempts begun, retries included. */
  attempt: number;
  /** The current attempt's reservation; 0 once settled or released. */
  reservedUsd: number;
  value?: unknown;
  costUsd?: number;
  failure?: StoredFailure;
  /** What the step's calls cost, line by line (see metering.ts). */
  lines?: CostLine[];
  /** The providers' own records of this step's calls, across attempts. */
  receipts?: ProviderReceipt[];
  /** The latest attempt's reservation, kept after it settles, to compare with what was charged. */
  reservationUsd?: number;
  /** Set when this step's call cost more than it reserved: the amount above. */
  overChargeUsd?: number;
}

export interface BeginRequest {
  key: string;
  kind: StepKind;
  owner: string;
  reserveUsd: number;
  optional: boolean;
  fromWriterReserve: boolean;
  /** false: outside the paid-call limit (see StepSpec.countsTowardStepLimit). Absent = counted. */
  countsTowardStepLimit?: boolean;
}

export interface StepLedger {
  read(key: string): Promise<LedgerStep | undefined>;
  /** A pending step left by another owner may have been charged: count its reservation as possibly charged. */
  abandon(key: string, owner: string): Promise<void>;
  /** Check the budget and, if it fits, write the step pending with its reservation. */
  begin(request: BeginRequest): Promise<{ started: true } | { started: false; reason: SkipReason }>;
  /** The attempt worked: save the value and turn the reservation into the measured cost. */
  finish(key: string, owner: string, value: unknown, costUsd: number, meter?: StepMeter): Promise<void>;
  /** The attempt failed and will be retried: release its reservation, or count it as possibly charged. */
  attemptFailed(key: string, owner: string, possiblyCharged: boolean, meter?: StepMeter): Promise<void>;
  /** The step failed for good. */
  fail(key: string, owner: string, failure: StoredFailure, meter?: StepMeter): Promise<void>;
  budget(): Promise<BudgetState>;
}

/** The step's cost lines and receipts after this attempt: lines replaced, receipts added to the earlier attempts'. */
export function metered(step: Pick<LedgerStep, 'lines' | 'receipts'>, meter: StepMeter | undefined): Pick<LedgerStep, 'lines' | 'receipts'> {
  if (!meter) return {};
  const receipts = [...(step.receipts ?? []), ...meter.receipts];
  return { ...(meter.lines.length ? { lines: meter.lines } : {}), ...(receipts.length ? { receipts } : {}) };
}
