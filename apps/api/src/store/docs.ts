// What is stored in Firestore, and how it becomes what the API returns.
//   tasks/{id}               TaskDoc: status, progress, budget, lease
//   tasks/{id}/steps/{key}   StepDoc: the ledger, one per pipeline step
//   tasks/{id}/result/final  ResultDoc: report and sources, written once by the final commit
//   budgets/{YYYY-MM-DD}     DayDoc: what the day's tasks have reserved and spent
import type { Timestamp } from '@google-cloud/firestore';
import type { BudgetState, LedgerStep, StoredFailure } from '@research-service/providers';
import type { CostLine, Progress, Report, Source, StopReason, TaskError, TaskOptions, TaskStatus, TaskSummary, TaskView, WrittenSentence } from '@research-service/shared';

/** Our own bug (not a provider's failure): its name and redacted message. Never shown by the API. */
export interface BugCause {
  kind: 'bug';
  name: string;
  message: string;
}

/** Why a task failed as far as we know: a provider's failure, or our own bug. */
export type InternalCause = StoredFailure | BugCause;

export interface TaskDoc {
  id: string;
  clientId: string;
  fingerprint: string;
  question: string;
  options: TaskOptions;
  simulated?: true;
  status: TaskStatus;
  outcome?: StopReason;
  error?: TaskError;
  /** The cause behind `error`, for logs and evals; never returned by the API. */
  internalError?: InternalCause & { step?: string };
  createdAt: Timestamp;
  startedAt?: Timestamp;
  finishedAt?: Timestamp;
  /** createdAt + 30 min: past this, the task is failed as timed out, whoever looks first. */
  hardDeadlineAt: Timestamp;
  /** The day the task's cap was reserved against. */
  day: string;
  version: number;
  progress: Progress;
  budget: BudgetState;
  costByKind: { valyuUsd: number; modelUsd: number; computeUsd: number };
  /** Written by the final commit, from the ledger. */
  costLines?: CostLine[];
  lease: { generation: number; expiresAt: Timestamp | null };
  /** Worker time used, summed across attempts; the 8-minute cap counts this. */
  activeMs: number;
  limits: { capUsd: number; maxSteps: number; maxRuntimeMs: number };
}

/** A ledger step as stored. The value is kept as JSON text: Firestore cannot hold arrays of arrays. */
export type StepDoc = Omit<LedgerStep, 'value'> & { valueJson?: string; updatedAt: Timestamp };

export interface ResultDoc {
  report: Report;
  sources: Source[];
  sentences: WrittenSentence[];
  headings: string[];
}

export interface DayDoc {
  /** The caps of tasks not yet final. */
  reservedUsd: number;
  /** What final tasks spent, possibly-charged calls included. */
  spentUsd: number;
  tasks: number;
}

export const FINAL_STATUSES: readonly TaskStatus[] = ['completed', 'failed'];
export const isFinal = (t: Pick<TaskDoc, 'status'>) => FINAL_STATUSES.includes(t.status);

/** Polling pace: quick while the task is young, slower later, 0 once final. */
export function pollAfterMs(task: TaskDoc, nowMs: number): number {
  if (isFinal(task)) return 0;
  const age = nowMs - task.createdAt.toMillis();
  if (age < 20_000) return 2_000;
  if (age < 180_000) return 4_000;
  return 8_000;
}

const iso = (t: Timestamp | undefined) => (t ? t.toDate().toISOString() : undefined);
const round = (usd: number) => Math.round(usd * 1e6) / 1e6;

export function toSummary(task: TaskDoc): TaskSummary {
  return {
    id: task.id,
    status: task.status,
    question: task.question,
    ...(task.outcome ? { outcome: task.outcome } : {}),
    ...(task.simulated ? { simulated: true as const } : {}),
    createdAt: iso(task.createdAt)!,
    ...(task.startedAt ? { startedAt: iso(task.startedAt)! } : {}),
    ...(task.finishedAt ? { finishedAt: iso(task.finishedAt)! } : {}),
    version: task.version,
    // The sum of the parts as shown, not the rounded sum: rounding each separately could put the total a millionth
    // above or below the spent and possibly-charged figures beside it.
    costUsd: round(round(task.budget.spentUsd) + round(task.budget.possiblyChargedUsd)),
  };
}

export function toView(task: TaskDoc, result: ResultDoc | undefined, nowMs: number): TaskView {
  return {
    ...toSummary(task),
    options: task.options,
    progress: task.progress,
    cost: {
      spentUsd: round(task.budget.spentUsd),
      possiblyChargedUsd: round(task.budget.possiblyChargedUsd),
      reservedUsd: round(task.budget.reservedUsd),
      ...(task.budget.overChargeUsd ? { overChargeUsd: round(task.budget.overChargeUsd) } : {}),
      byKind: {
        valyuUsd: round(task.costByKind.valyuUsd),
        modelUsd: round(task.costByKind.modelUsd),
        computeUsd: round(task.costByKind.computeUsd),
      },
      ...(task.costLines ? { lines: task.costLines } : {}),
    },
    limits: task.limits,
    ...(task.status === 'completed' && result ? { report: result.report, sources: result.sources } : {}),
    ...(task.status === 'failed' && task.error ? { error: task.error } : {}),
    pollAfterMs: pollAfterMs(task, nowMs),
  };
}
