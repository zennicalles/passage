// The rules every arm table passes through before it is printed, written before any run (12 Dec):
// 1. The question list comes from the plan, never from the rows that exist: a missing row refuses the table.
// 2. An arm's own failure (step cap, money cap, timeout, invalid output, refusal...) scores 0 for that question.
//    Only a harness fault (our crash, a provider outage after retries, out of credit) may be rerun, and the rerun
//    replaces it. Two scored attempts for one question and arm refuse the table (a retry counted twice).
// 3. Each scored row must show, in its logged requests, the change its arm claims (model, tools, follow-up
//    searches); a row without it refuses the table.
// Also: the do-nothing control, a seeded derangement that pairs each question with another question's output.
import { seededRng } from '../planted/mutate.ts';

export type LoggedRequest = { kind: 'model' | 'valyu'; model?: string; tool?: string; round?: number };
export type ArmRow<S> = {
  questionId: string; arm: string; attempt: number;
  outcome: string;           // the task's StopReason
  harnessFault: boolean;     // true only for faults outside the arm's control
  requests: LoggedRequest[];
  scores: S | null;          // null when the outcome is a failure
};
export type ArmSpec = { id: string; model?: string; tools?: string[]; followUpRound?: boolean };
export type Plan = { questionIds: string[]; arms: ArmSpec[] };

export class TableRefused extends Error {
  override readonly name = 'TableRefused';
  readonly reasons: string[];
  constructor(reasons: string[]) {
    super(`table refused:\n- ${reasons.join('\n- ')}`);
    this.reasons = reasons;
  }
}

const SCORED_OUTCOMES = new Set(['complete', 'complete_partial']);

/** Why a row does not prove its arm's change, or null when it does. */
export function missingChange(spec: ArmSpec, requests: LoggedRequest[]): string | null {
  const models = requests.filter((r) => r.kind === 'model');
  if (spec.model && !models.some((r) => r.model === spec.model)) return `no request to model ${spec.model}`;
  if (spec.model && models.some((r) => r.model && r.model !== spec.model)) return `a request went to another model than ${spec.model}`;
  for (const tool of spec.tools ?? []) if (!requests.some((r) => r.tool === tool)) return `tool ${tool} never used`;
  if (spec.followUpRound === true && !requests.some((r) => r.kind === 'valyu' && r.round === 2)) return 'no follow-up search sent';
  if (spec.followUpRound === false && requests.some((r) => r.kind === 'valyu' && r.round === 2)) return 'a follow-up search was sent';
  return null;
}

/**
 * One scored row per plan question and arm, or a refusal listing every broken rule. `zero` is the score an arm's own
 * failure gets for that question (built by the caller, since only it knows the question's denominators).
 */
export function gateRows<S>(plan: Plan, rows: ArmRow<S>[], zero: (questionId: string) => S): Map<string, Map<string, S>> {
  const reasons: string[] = [];
  const table = new Map<string, Map<string, S>>();
  for (const spec of plan.arms) {
    const byQuestion = new Map<string, S>();
    for (const q of plan.questionIds) {
      const mine = rows.filter((r) => r.arm === spec.id && r.questionId === q).sort((a, b) => a.attempt - b.attempt);
      const counted = mine.filter((r) => !r.harnessFault);
      if (!mine.length) reasons.push(`${spec.id} ${q}: no row (dropped question)`);
      else if (!counted.length) reasons.push(`${spec.id} ${q}: only harness faults, never rerun`);
      else if (counted.length > 1) reasons.push(`${spec.id} ${q}: ${counted.length} scored attempts (a retry counted twice)`);
      else {
        const row = counted[0]!;
        if (mine.some((r) => r.attempt > row.attempt)) reasons.push(`${spec.id} ${q}: a harness fault after the scored attempt`);
        const scored = SCORED_OUTCOMES.has(row.outcome);
        if (scored) {
          const missing = missingChange(spec, row.requests);
          if (missing) reasons.push(`${spec.id} ${q}: ${missing}`);
        }
        byQuestion.set(q, scored && row.scores ? row.scores : zero(q));
      }
    }
    for (const r of rows) if (r.arm === spec.id && !plan.questionIds.includes(r.questionId)) reasons.push(`${spec.id} ${r.questionId}: a row for a question not in the plan`);
    table.set(spec.id, byQuestion);
  }
  for (const r of rows) if (!plan.arms.some((a) => a.id === r.arm)) reasons.push(`${r.arm}: rows for an arm not in the plan`);
  if (reasons.length) throw new TableRefused([...new Set(reasons)]);
  return table;
}

/** The do-nothing control: question i is scored against the output of question pairing[i], never its own. */
export function derangement(ids: string[], seed: string): Map<string, string> {
  if (ids.length < 2) throw new Error('a derangement needs at least two questions');
  const rng = seededRng(`derange|${seed}`);
  for (;;) {
    const shuffled = [...ids];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    if (shuffled.every((x, i) => x !== ids[i])) return new Map(ids.map((id, i) => [id, shuffled[i]!]));
  }
}
