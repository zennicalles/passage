// The home page's "see it first" row: each finished example shown by the state it honestly ended in.
// Everything comes from the task's own summary (status, outcome, the simulated flag, times, cost).
import type { TaskSummary } from './contract';

export type ExampleState = 'complete' | 'partial' | 'nothing' | 'failed';

export const EXAMPLE_STATE: Record<ExampleState, { label: string; shows: string }> = {
  complete: { label: 'Complete', shows: 'A finished report. Every claim opens the passage it rests on.' },
  partial: { label: 'Stopped early', shows: 'It reached a limit, kept what it had, and says so.' },
  nothing: { label: 'Nothing found', shows: 'A result, not a failure: it says what it searched and that finding nothing is not a no.' },
  failed: { label: 'Failed', shows: 'A visible failure: the reason, and what was spent before it stopped.' },
};

const ORDER: ExampleState[] = ['complete', 'partial', 'nothing', 'failed'];

/** The state a finished task ended in; undefined for a task that has not finished. */
export function exampleState(t: TaskSummary): ExampleState | undefined {
  if (t.status === 'completed') return t.outcome === 'complete_partial' ? 'partial' : t.outcome === 'no_evidence' ? 'nothing' : 'complete';
  // no_sources: tasks stored before nothing-found became a completed result ended failed when nothing was found.
  if (t.status === 'failed') return t.outcome === 'no_sources' ? 'nothing' : 'failed';
  return undefined;
}

/** Finished examples in the order a reviewer should meet them: complete, stopped early, nothing found, failed. */
export function orderExamples(tasks: TaskSummary[]): { task: TaskSummary; state: ExampleState }[] {
  return tasks
    .flatMap((task) => { const state = exampleState(task); return state ? [{ task, state }] : []; })
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}

/** "48 s", "3 min", or undefined when the task has no start or end time. */
export function duration(t: TaskSummary): string | undefined {
  if (!t.startedAt || !t.finishedAt) return undefined;
  const s = Math.round((Date.parse(t.finishedAt) - Date.parse(t.startedAt)) / 1000);
  if (!Number.isFinite(s) || s < 0) return undefined;
  return s < 120 ? `${s} s` : `${Math.round(s / 60)} min`;
}
