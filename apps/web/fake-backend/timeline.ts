// What a fake task looks like after a given time. Pure, so tests can ask for any moment.
// A task walks through the stages one "tick" each; a simulated failure stops it partway.

import type { CostLine, CreateTaskRequest, SearchRecord, Stage, StopReason, TaskView } from '../lib/contract.ts';
import { FAILURE_MESSAGES, SIMULATED_PREFIX } from '@research-service/shared';
import { PLAN, REPORT, SEARCHES, SOURCES } from './fixtures.ts';

export interface FakeTask {
  id: string;
  clientId?: string;
  request: CreateTaskRequest;
  createdAtMs: number;
  /** Finish with outcome complete_partial: a report, marked as stopped early. */
  partial?: true;
  /** Every search runs and comes back empty: ends completed/no_evidence (contract item 22), not simulated. */
  nothingFound?: true;
}

// Stage boundaries in ticks: queued [0,1), planning [1,2), searching [2,5), selecting [5,6),
// writing [6,7), checking [7,8), done at 8.
const SEARCH_START = 2;
const SEARCH_END = 5;
const DONE = 8;
type Simulated = NonNullable<NonNullable<CreateTaskRequest['options']>['simulateFailure']>;
// worker_crash is not a failure: the worker dies once mid-search and the task finishes on a retry.
const CRASH_AT = 3;
const POSSIBLY_CHARGED_USD = 0.005; // the lost call, counted at its worst case
const FAIL_AT: Record<Exclude<Simulated, 'worker_crash' | 'no_sources'>, number> = {
  provider_error: 4,
  timeout: 6,
};
// Item 22: simulate 'no_sources' ends completed/no_evidence with no paid call and no search, shortly after planning.
const SIMULATED_NOTHING_AT = 2;

/** The code-written report of a task that found nothing (item 22), as the writer's noEvidenceReport words it. */
function nothingReport(searchCount: number, simulated: boolean): NonNullable<TaskView['report']> {
  const lines = simulated
    ? ['This is a simulated result: no search was run, so nothing was found. It shows how the page looks when a question finds no evidence.']
    : [`None of the ${searchCount} searches of PubMed, ClinicalTrials.gov and the web returned a result.`,
      'This means the search found nothing, not that the answer is no.',
      'Check the spelling of the name.'];
  return { markdown: `${lines.join(' ')}\n`, citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [] };
}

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

// Invented usage, priced so the lines add up to the task's spend, as the contract requires.
const INPUT_PRICE = 0.75 / 1_000_000;
const OUTPUT_PRICE = 3.75 / 1_000_000;
const COMPUTE_PER_SECOND = 0.00002525;
const MODEL_USAGE = { input: 40_000, output: 6_000, thinking: 2_000 };
const FINAL_MODEL_USD = (MODEL_USAGE.input * INPUT_PRICE) + (MODEL_USAGE.output + MODEL_USAGE.thinking) * OUTPUT_PRICE;

const DATASET_OF: Record<SearchRecord['family'], string> = {
  papers: 'valyu/valyu-pubmed', preprints: 'valyu/valyu-medrxiv', trials: 'valyu/valyu-clinical-trials', patents: 'valyu/valyu-patents',
  drug_labels: 'valyu/valyu-drug-labels', compounds: 'valyu/valyu-chembl', web: 'web',
};

function costLines(searches: SearchRecord[], computeUsd: number, possiblyChargedUsd: number): CostLine[] {
  const byFamily = new Map<string, { units: number; usd: number }>();
  for (const s of searches) {
    const f = byFamily.get(DATASET_OF[s.family]) ?? { units: 0, usd: 0 };
    byFamily.set(DATASET_OF[s.family], { units: f.units + (s.resultCount ?? 0), usd: f.usd + (s.costUsd ?? 0) });
  }
  const round = (x: number) => Number(x.toFixed(6));
  return [
    ...[...byFamily].filter(([, f]) => f.units > 0).map(([dataset, f]): CostLine => ({ kind: 'valyu_results', detail: dataset, units: f.units, unitPriceUsd: round(f.usd / f.units), usd: round(f.usd) })),
    { kind: 'model_input_tokens', detail: 'claude-haiku-5-5', units: MODEL_USAGE.input, unitPriceUsd: INPUT_PRICE, usd: round(MODEL_USAGE.input * INPUT_PRICE) },
    { kind: 'model_output_tokens', detail: 'claude-haiku-5-5', units: MODEL_USAGE.output, unitPriceUsd: OUTPUT_PRICE, usd: round(MODEL_USAGE.output * OUTPUT_PRICE) },
    { kind: 'model_thinking_tokens', detail: 'claude-haiku-5-5', units: MODEL_USAGE.thinking, unitPriceUsd: OUTPUT_PRICE, usd: round(MODEL_USAGE.thinking * OUTPUT_PRICE) },
    { kind: 'compute_seconds', units: Math.round(computeUsd / COMPUTE_PER_SECOND), unitPriceUsd: COMPUTE_PER_SECOND, usd: computeUsd, estimated: true },
    ...(possiblyChargedUsd > 0
      ? [{ kind: 'possibly_charged', detail: 'valyu/valyu-clinical-trials', units: 1, unitPriceUsd: possiblyChargedUsd, usd: possiblyChargedUsd, estimated: true } satisfies CostLine]
      : []),
  ];
}

export const PARTIAL_NOTE = 'Stopped early: the search budget ran out before the patent and compound searches, so this report covers papers, trials and the web only.';

export function viewAt(task: FakeTask, nowMs: number, tickMs: number): TaskView {
  const ageMs = Math.max(0, nowMs - task.createdAtMs);
  const simulate = task.request.options?.simulateFailure;
  const crash = simulate === 'worker_crash';
  const simNothing = simulate === 'no_sources';
  const nothing = simNothing || task.nothingFound === true;
  const failure = simulate === 'worker_crash' || simulate === 'no_sources' ? undefined : simulate;
  const endTick = failure ? FAIL_AT[failure] : simNothing ? SIMULATED_NOTHING_AT : DONE;
  const tick = Math.min(ageMs / tickMs, endTick);
  const final = ageMs / tickMs >= endTick;
  const stage = final && !failure ? 'done' : stageAt(tick);
  // Nothing found shows every search as empty (none at all when simulated); the others show the fixture's searches.
  let searches = simNothing ? [] : searchesShown(tick);
  // Like the pipeline, every search carries the task's date range.
  const range = task.request.options?.dateRange;
  if (range) searches = searches.map((s) => ({ ...s, dateRange: range }));
  if (task.nothingFound) searches = (final ? SEARCHES : searches).map((s) => ({ ...s, status: 'empty', resultCount: 0, costUsd: 0 }));
  if (failure === 'provider_error') searches = searches.map((s) => ({ ...s, status: 'failed', resultCount: undefined, costUsd: 0, error: 'Simulated failure.' }));
  if (final && !nothing && failure !== 'provider_error') searches = range ? SEARCHES.map((s) => ({ ...s, dateRange: range })) : SEARCHES;

  const valyuUsd = searches.reduce((sum, s) => sum + (s.costUsd ?? 0), 0);
  const modelUsd = simNothing ? 0 : final && !failure && !nothing ? FINAL_MODEL_USD : tick >= 2 ? 0.004 : 0;
  const computeUsd = Number((Math.min(ageMs, 480_000) / 1000 * COMPUTE_PER_SECOND).toFixed(5));
  const spentUsd = failure || simNothing ? 0 : Number((valyuUsd + modelUsd + computeUsd).toFixed(4));
  const possiblyChargedUsd = crash && tick >= CRASH_AT ? POSSIBLY_CHARGED_USD : 0;
  const restarting = crash && tick >= CRASH_AT && tick < CRASH_AT + 0.5;
  const outcome: StopReason | undefined = final
    ? (failure ?? (nothing ? 'no_evidence' : task.partial ? 'complete_partial' : 'complete')) : undefined;
  const status = final ? (failure ? 'failed' : 'completed') : tick < 1 ? 'queued' : 'running';
  const createdAt = new Date(task.createdAtMs).toISOString();

  return {
    id: task.id,
    status,
    question: task.request.question,
    outcome,
    ...((failure || crash || simNothing) && final ? { simulated: true as const } : {}),
    createdAt,
    startedAt: tick >= 1 ? new Date(task.createdAtMs + tickMs).toISOString() : undefined,
    finishedAt: final ? new Date(task.createdAtMs + endTick * tickMs).toISOString() : undefined,
    // Changes whenever anything a viewer can see changes, so it can serve as the ETag.
    version: Math.floor(tick) * 100 + searches.length + (final ? 50 : 0),
    costUsd: spentUsd,
    options: task.request.options ?? {},
    progress: {
      stage,
      message: restarting ? 'The worker stopped; a new one is resuming from the saved steps'
        : stage === 'searching' ? `Searching (${searches.length} of ${SEARCHES.length})` : STAGE_MESSAGES[stage],
      // stepsDone as engine counts it: searches no longer pending. The web does not read totalSteps (it counts
      // every step, not searches), so the fake leaves it out.
      stepsDone: searches.filter((s) => s.status !== 'pending').length,
      searches,
      plan: tick >= SEARCH_START && !simNothing ? PLAN : undefined,
    },
    cost: {
      spentUsd,
      possiblyChargedUsd,
      reservedUsd: final ? 0 : 0.05,
      byKind: { valyuUsd: failure ? 0 : valyuUsd, modelUsd: failure ? 0 : modelUsd, computeUsd: failure ? 0 : computeUsd },
      lines: final && !failure && !simNothing ? costLines(searches, computeUsd, possiblyChargedUsd) : undefined,
    },
    limits: { capUsd: 0.4, maxSteps: 30, maxRuntimeMs: 480_000 },
    report: final && !failure
      ? (nothing ? nothingReport(searches.length, simNothing) : task.partial ? { ...REPORT, note: PARTIAL_NOTE } : REPORT) : undefined,
    sources: final && !failure ? (nothing ? [] : SOURCES) : undefined,
    error: final && failure
      ? { reason: failure, message: SIMULATED_PREFIX + FAILURE_MESSAGES[failure].message, retryable: FAILURE_MESSAGES[failure].retryable, provider: failure === 'provider_error' ? 'valyu' as const : undefined }
      : undefined,
    pollAfterMs: pollAfterMs(ageMs, final),
  };
}
