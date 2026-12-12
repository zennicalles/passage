// What a fake task looks like after a given time. Pure, so tests can ask for any moment.
// A task walks through the stages one "tick" each; a simulated failure stops it partway.

import type { CreateTaskRequest, SearchRecord, Stage, StopReason, TaskView } from '../lib/contract.ts';
import { FAILURE_MESSAGES, SIMULATED_PREFIX } from '@research-service/shared';
import { PLAN, REPORT, SEARCHES, SOURCES } from './fixtures.ts';

export interface FakeTask {
  id: string;
  clientId?: string;
  request: CreateTaskRequest;
  createdAtMs: number;
  /** Finish with outcome complete_partial: a report, marked as stopped early. */
  partial?: true;
}

// Stage boundaries in ticks: queued [0,1), planning [1,2), searching [2,5), selecting [5,6),
// writing [6,7), checking [7,8), done at 8.
const SEARCH_START = 2;
const SEARCH_END = 5;
const DONE = 8;
const FAIL_AT: Record<NonNullable<NonNullable<CreateTaskRequest['options']>['simulateFailure']>, number> = {
  provider_error: 4,
  no_sources: 5,
  timeout: 6,
};

// The agreed schedule (CONTRACT.md Part 0, C4): 2 s for 20 s, 4 s to 3 min, 8 s after, 0 when final.
export function pollAfterMs(ageMs: number, final: boolean): number {
  if (final) return 0;
  if (ageMs < 20_000) return 2_000;
  if (ageMs < 180_000) return 4_000;
  return 8_000;
}

function stageAt(tick: number): Stage {
  if (tick < 1) return 'queued';
  if (tick < SEARCH_START) return 'planning';
  if (tick < SEARCH_END) return 'searching';
  if (tick < 6) return 'selecting';
  if (tick < 7) return 'writing';
  if (tick < DONE) return 'checking';
  return 'done';
}

function searchesShown(tick: number): SearchRecord[] {
  if (tick < SEARCH_START) return [];
  const fraction = Math.min(1, (tick - SEARCH_START) / (SEARCH_END - SEARCH_START));
  return SEARCHES.slice(0, Math.floor(fraction * SEARCHES.length));
}

const STAGE_MESSAGES: Record<Stage, string> = {
  queued: 'Waiting for a worker',
  planning: 'Splitting the question into sub-questions',
  searching: 'Searching',
  selecting: 'Merging duplicates and choosing sources',
  writing: 'Writing the report from numbered passages',
  checking: 'Checking every citation',
  done: 'Done',
};

export const PARTIAL_NOTE = 'Stopped early: the search budget ran out before the patent and compound searches, so this report covers papers, trials and the web only.';

export function viewAt(task: FakeTask, nowMs: number, tickMs: number): TaskView {
  const ageMs = Math.max(0, nowMs - task.createdAtMs);
  const failure = task.request.options?.simulateFailure;
  const endTick = failure ? FAIL_AT[failure] : DONE;
  const tick = Math.min(ageMs / tickMs, endTick);
  const final = ageMs / tickMs >= endTick;
  const stage = final && !failure ? 'done' : stageAt(tick);
  // A no_sources failure shows every search as empty; the others show the fixture's searches.
  let searches = searchesShown(tick);
  if (failure === 'no_sources') searches = searches.map((s) => ({ ...s, status: 'empty', resultCount: 0, costUsd: 0 }));
  if (failure === 'provider_error') searches = searches.map((s) => ({ ...s, status: 'failed', resultCount: undefined, costUsd: 0, error: 'Simulated failure.' }));
  if (final && failure !== 'no_sources' && failure !== 'provider_error') searches = SEARCHES;

  const valyuUsd = searches.reduce((sum, s) => sum + (s.costUsd ?? 0), 0);
  const modelUsd = final && !failure ? 0.061 : tick >= 2 ? 0.004 : 0;
  const computeUsd = Number((Math.min(ageMs, 480_000) / 1000 * 0.00002525).toFixed(5));
  const spentUsd = failure ? 0 : Number((valyuUsd + modelUsd + computeUsd).toFixed(4));
  const outcome: StopReason | undefined = final ? (failure ?? (task.partial ? 'complete_partial' : 'complete')) : undefined;
  const status = final ? (failure ? 'failed' : 'completed') : tick < 1 ? 'queued' : 'running';
  const createdAt = new Date(task.createdAtMs).toISOString();

  return {
    id: task.id,
    status,
    question: task.request.question,
    outcome,
    ...(failure && final ? { simulated: true as const } : {}),
    createdAt,
    startedAt: tick >= 1 ? new Date(task.createdAtMs + tickMs).toISOString() : undefined,
    finishedAt: final ? new Date(task.createdAtMs + endTick * tickMs).toISOString() : undefined,
    // Changes whenever anything a viewer can see changes, so it can serve as the ETag.
    version: Math.floor(tick) * 100 + searches.length + (final ? 50 : 0),
    costUsd: spentUsd,
    options: task.request.options ?? {},
    progress: {
      stage,
      message: stage === 'searching' ? `Searching (${searches.length} of ${SEARCHES.length})` : STAGE_MESSAGES[stage],
      stepsDone: searches.length + (tick >= SEARCH_START ? 1 : 0),
      searches,
      plan: tick >= SEARCH_START ? PLAN : undefined,
    },
    cost: {
      spentUsd,
      possiblyChargedUsd: 0,
      reservedUsd: final ? 0 : 0.05,
      byKind: { valyuUsd: failure ? 0 : valyuUsd, modelUsd: failure ? 0 : modelUsd, computeUsd: failure ? 0 : computeUsd },
    },
    limits: { capUsd: 0.4, maxSteps: 30, maxRuntimeMs: 480_000 },
    report: final && !failure ? (task.partial ? { ...REPORT, note: PARTIAL_NOTE } : REPORT) : undefined,
    sources: final && !failure ? SOURCES : undefined,
    error: final && failure
      ? { reason: failure, message: SIMULATED_PREFIX + FAILURE_MESSAGES[failure].message, retryable: FAILURE_MESSAGES[failure].retryable, provider: failure === 'provider_error' ? 'valyu' as const : undefined }
      : undefined,
    pollAfterMs: pollAfterMs(ageMs, final),
  };
}
