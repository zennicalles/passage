// The budget rule, as one pure function both ledgers call inside their own atomic write (a Map in memory, a
// Firestore transaction in the worker). "The day admits tasks, the task admits calls": this file is the second half.
import type { SkipReason } from '@research-service/shared';

export interface BudgetState {
  capUsd: number;
  /** Measured cost of finished calls. */
  spentUsd: number;
  /** Calls whose outcome is unknown, at their worst case. */
  possiblyChargedUsd: number;
  /** Calls in flight now, at their worst case. */
  reservedUsd: number;
  /** Money still set aside for the writer, so research cannot spend it. */
  writerReserveLeftUsd: number;
  /** Compute's worst case, set aside for the whole task (8 min of worker time plus start-up). */
  computeReserveUsd: number;
  /** Paid attempts begun so far (retries count). */
  paidSteps: number;
  maxSteps: number;
  /** Writer attempts still kept back from maxSteps. */
  writerStepsLeft: number;
  /**
   * What calls cost above their own reservations, summed. Above zero only if a price or a token bound is wrong;
   * from then on the task is at wrap-up. Absent on budgets stored before it existed.
   */
  overChargeUsd?: number;
}

export interface ReservationRequest {
  reserveUsd: number;
  optional: boolean;
  fromWriterReserve: boolean;
  paid: boolean;
  /** false: a paid step outside the paid-call limit (the question-kind call). Its money counts all the same. */
  countsTowardStepLimit?: boolean;
}

export const WRAP_UP_SHARE = 0.8;

/**
 * Research's share of the cap: what is left once the writer's and compute's money is set aside. Measured against
 * the whole cap instead, the 80% point could never be reached before the 'cap' refusal (shown by the evals).
 */
export function researchShareUsd(s: BudgetState): number {
  return Math.max(0, s.capUsd - s.writerReserveLeftUsd - s.computeReserveUsd);
}

/**
 * The wrap-up rule: once spent + possibly charged reaches 80% of research's share, optional steps (more searches,
 * the follow-up round) stop and the report is written with what the task has. Reserved money does not count.
 */
export function wrapUpReached(s: BudgetState): boolean {
  // A call that cost more than its worst case means the reservations cannot be trusted: spend nothing optional.
  if ((s.overChargeUsd ?? 0) > 0) return true;
  return s.spentUsd + s.possiblyChargedUsd >= WRAP_UP_SHARE * researchShareUsd(s);
}

/** Everything the cap already has to cover. */
export function committedUsd(s: BudgetState): number {
  return s.spentUsd + s.possiblyChargedUsd + s.reservedUsd + s.writerReserveLeftUsd + s.computeReserveUsd;
}

/** May this step start? If so, the state after reserving its worst case. */
export function reserve(s: BudgetState, r: ReservationRequest): { ok: true; state: BudgetState } | { ok: false; reason: SkipReason } {
  if (r.optional && wrapUpReached(s)) return { ok: false, reason: 'wrap_up' };
  const counted = r.paid && r.countsTowardStepLimit !== false;
  if (counted) {
    const keptForWriter = r.fromWriterReserve ? 0 : s.writerStepsLeft;
    if (s.paidSteps + 1 + keptForWriter > s.maxSteps) return { ok: false, reason: 'step_limit' };
  }
  // A writer step first uses the money set aside for it; only the rest must fit in what is left of the cap.
  const fromReserve = r.fromWriterReserve ? Math.min(r.reserveUsd, s.writerReserveLeftUsd) : 0;
  const extra = r.reserveUsd - fromReserve;
  if (committedUsd(s) + extra > s.capUsd + 1e-12) return { ok: false, reason: 'cap' };
  return {
    ok: true,
    state: {
      ...s,
      reservedUsd: s.reservedUsd + r.reserveUsd,
      writerReserveLeftUsd: s.writerReserveLeftUsd - fromReserve,
      paidSteps: s.paidSteps + (counted ? 1 : 0),
      writerStepsLeft: r.fromWriterReserve && r.paid ? Math.max(0, s.writerStepsLeft - 1) : s.writerStepsLeft,
    },
  };
}

/** What a call cost above its reservation, or 0. Differences under a billionth of a dollar are rounding. */
export function overChargeOf(reservedUsd: number, costUsd: number): number {
  const over = costUsd - reservedUsd;
  return over > 1e-9 ? over : 0;
}

/**
 * A call finished: its reservation becomes its measured cost. A cost above the reservation is still counted in full
 * (it was charged), and is added to overChargeUsd, which puts the task at wrap-up.
 */
export function settle(s: BudgetState, reservedUsd: number, costUsd: number): BudgetState {
  const over = overChargeOf(reservedUsd, costUsd);
  return {
    ...s,
    reservedUsd: Math.max(0, s.reservedUsd - reservedUsd),
    spentUsd: s.spentUsd + costUsd,
    ...(over > 0 ? { overChargeUsd: (s.overChargeUsd ?? 0) + over } : {}),
  };
}

/** A call's outcome is unknown: its reservation is counted as possibly charged. Otherwise it is simply released. */
export function release(s: BudgetState, reservedUsd: number, possiblyCharged: boolean): BudgetState {
  return {
    ...s,
    reservedUsd: Math.max(0, s.reservedUsd - reservedUsd),
    possiblyChargedUsd: s.possiblyChargedUsd + (possiblyCharged ? reservedUsd : 0),
  };
}

/**
 * The start check: a task whose cap cannot cover the planner, the writer and compute at their worst would fail
 * part-way, so it ends at once as budget_exceeded, before any paid call.
 */
export function startCheck(limits: { capUsd: number; plannerWorstUsd: number; writerReserveUsd: number; computeReserveUsd: number }): boolean {
  return limits.plannerWorstUsd + limits.writerReserveUsd + limits.computeReserveUsd <= limits.capUsd + 1e-12;
}
