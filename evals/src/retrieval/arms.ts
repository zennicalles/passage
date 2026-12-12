// Runs one question through the retrieval arms (named-study search off, on, an extra-searches control, an agent loop)
// and scores each by recall of its expected studies.
//   baseline: one plain search of the question as typed.
//   off:      the pipeline with named-study search switched off (code-fixed families stay on: base design).
//   on:       the switch on: the planner's names (origin 'plan', round 1) and the follow-up step's (origin
//             'follow_up', round 2) are searched by name.
//   control:  switch off, but the same planner call and the same number of extra searches, worded as ordinary
//             queries (the question and its sub-questions).
//   loop:     E10's B arm, a model loop with one search tool (needs a converse client).
// Every arm runs whole and independently: the plan origin acts in round 1, so no arm can replay another's round 1.
// Arms are scored on the sources select kept (what the writer would see); the baseline on its raw results,
// because it has no select step. Select can drop a result, so this is conservative for our arms.
import type { ModelClient, Source, TaskOptions, ValyuClient, ValyuSearchOptions } from '@research-service/shared';
import { runRetrieval, type ConverseClient, type RetrievalRun } from '@research-service/research/evals';
import type { LoggedRequest } from '../score/gate.ts';
import type { Question } from '../questions/schema.ts';
import { identityOf, isStudy } from './identity.ts';
import { recall, resultsOfSource } from './score.ts';

export const BASELINE_OPTIONS: ValyuSearchOptions = { maxNumResults: 10, responseLength: 4000 };
export type ArmName = 'baseline' | 'off' | 'control' | 'on' | 'loop';
export const PIPELINE_ARMS = ['off', 'on', 'control', 'loop'] as const;
export type ArmScore = {
  found: string[]; missed: string[]; total: number; recall: number; costUsd: number; secs: number;
  requests?: LoggedRequest[];
};
/** Which kind of search brought in each expected study an arm found: a named-study search of either origin, or ordinary. */
export type Origin = 'plan' | 'follow_up' | 'ordinary';
export type StudyOrigin = { study: string; origins: Origin[] };
export type FollowUpFind = { question: string; study: string; searchedFor: string; namedIn: string };

export type QuestionArms = {
  question: string;
  arms: Partial<Record<ArmName, ArmScore>>;
  /** For "on": each found study and the searches that brought it in (which origin brought each one in). */
  onOrigins?: StudyOrigin[];
  foundOnlyByFollowUp: FollowUpFind[];
  promptHashes?: RetrievalRun['promptHashes'];
  errors: Partial<Record<ArmName, string>>;
};

const optionsOf = (q: Question): TaskOptions => (q.dateRange ? { dateRange: q.dateRange } : {}) as TaskOptions;
const seconds = (started: number) => (Date.now() - started) / 1000;

/** What the arm sent, for the table gate's proof that the arm's change went out (gate.ts rule 3). */
export function requestsOf(run: RetrievalRun): LoggedRequest[] {
  const named = new Set(run.namedStudies.flatMap((n) => n.searchIds));
  return run.searches.filter((x) => x.status !== 'skipped_budget').map((x) => ({
    kind: 'valyu' as const, round: x.round, named: named.has(x.id) || !!x.trigger, extra: x.round === 2 || !x.subQuestionId,
  }));
}

function scoreRun(q: Question, run: RetrievalRun, unreachable: Set<string>, secs: number): ArmScore {
  const r = recall(q.expected, run.selection.sources.flatMap(resultsOfSource), unreachable);
  return { ...r, costUsd: run.costUsd.valyu + run.costUsd.model, secs, requests: requestsOf(run) };
}

/** For each found study: the origins of the searches that returned the kept sources that are that study. */
export function originsOf(q: Question, run: RetrievalRun, found: string[]): StudyOrigin[] {
  const originOf = new Map<string, Origin>();
  for (const n of run.namedStudies) for (const id of n.searchIds) originOf.set(id, n.origin);
  for (const x of run.searches) if (x.trigger && !originOf.has(x.id)) originOf.set(x.id, 'follow_up');
  return q.expected.filter((st) => found.includes(st.study)).map((st) => {
    const sources = run.selection.sources.filter((src: Source) => resultsOfSource(src).some((r) => isStudy(identityOf(r), st.ids)));
    const origins = new Set(sources.flatMap((src) => src.foundBy.map((id) => originOf.get(id) ?? 'ordinary')));
    return { study: st.study, origins: (['plan', 'follow_up', 'ordinary'] as const).filter((o) => origins.has(o)) };
  });
}

/** About 300 characters of the passage around the first mention of the name, cut at word boundaries. */
export function excerptAround(text: string, name: string, width = 300): string {
  const at = text.indexOf(name);
  if (at < 0) return text.slice(0, width);
  let start = Math.max(0, at - Math.floor((width - name.length) / 2));
  let end = Math.min(text.length, start + width);
  start = Math.max(0, end - width);
  if (start > 0) start = text.indexOf(' ', start) + 1 || start;
  if (end < text.length) end = text.lastIndexOf(' ', end) > at + name.length ? text.lastIndexOf(' ', end) : end;
  return `${start > 0 ? '…' : ''}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${end < text.length ? '…' : ''}`;
}

/** For each study "on" found and "off" did not: the follow-up search that returned it, and the passage that named it. */
export function followUpFinds(q: Question, off: ArmScore, on: RetrievalRun): FollowUpFind[] {
  const finds: FollowUpFind[] = [];
  const passageText = new Map(on.selection.passages.map((p) => [p.id, p.text]));
  for (const study of q.expected) {
    if (off.found.includes(study.study)) continue;
    for (const search of on.searches.filter((s) => s.round === 2)) {
      const results = on.responses[search.id]?.results ?? [];
      if (!results.some((r) => isStudy(identityOf(r), study.ids))) continue;
      const name = search.trigger?.name ?? search.query;
      const named = search.trigger?.namedIn.map((id) => passageText.get(id) ?? '').find((t) => t.includes(name)) ?? '';
      finds.push({ question: q.id, study: study.study, searchedFor: name, namedIn: excerptAround(named, name) });
      break;
    }
  }
  return finds;
}

export async function runQuestionArms(
  q: Question,
  deps: {
    valyu: ValyuClient; model: ModelClient; unreachable: Set<string>; arms?: ArmName[]; converse?: ConverseClient;
    /** Receives every pipeline arm's full run, so the caller can save its ledger (the writer replays it later). */
    onRun?: (arm: ArmName, run: RetrievalRun) => void;
  },
): Promise<QuestionArms> {
  const want = new Set(deps.arms ?? ['baseline', 'off', 'control', 'on']);
  const out: QuestionArms = { question: q.id, arms: {}, foundOnlyByFollowUp: [], errors: {} };
  const signal = new AbortController().signal;
  const attempt = async (arm: ArmName, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { out.errors[arm] = e instanceof Error ? e.message : String(e); }
  };

  if (want.has('baseline')) await attempt('baseline', async () => {
    const started = Date.now();
    const opts = { ...BASELINE_OPTIONS, ...(q.dateRange?.from ? { startDate: q.dateRange.from } : {}), ...(q.dateRange?.to ? { endDate: q.dateRange.to } : {}) };
    const res = await deps.valyu.search(q.question, opts, signal);
    out.arms.baseline = { ...recall(q.expected, res.results, deps.unreachable), costUsd: res.costUsd, secs: seconds(started) };
  });

  const runs: Partial<Record<ArmName, RetrievalRun>> = {};
  for (const arm of PIPELINE_ARMS) {
    if (!want.has(arm)) continue;
    await attempt(arm, async () => {
      if (arm === 'loop' && !deps.converse) throw new Error('the loop arm needs a converse client');
      const started = Date.now();
      const run = await runRetrieval(q.question, optionsOf(q), arm === 'loop'
        ? { arm: 'off', harness: 'loop-one', converse: deps.converse!, valyu: deps.valyu, model: deps.model }
        : { arm, valyu: deps.valyu, model: deps.model });
      runs[arm] = run;
      deps.onRun?.(arm, run);
      out.arms[arm] = scoreRun(q, run, deps.unreachable, seconds(started));
      out.promptHashes ??= run.promptHashes;
    });
  }
  const on = runs.on, offScore = out.arms.off, onScore = out.arms.on;
  if (on && onScore) out.onOrigins = originsOf(q, on, onScore.found);
  if (on && offScore) out.foundOnlyByFollowUp = followUpFinds(q, offScore, on);
  return out;
}
