// Runs one question through the four retrieval arms and scores each by recall of its expected studies.
//   baseline: one plain search of the question as typed.
//   off:      our pipeline (plan, routed round-1 searches, select), no follow-up round.
//   on:       the same, plus the follow-up round. It replays off's round 1 exactly, so the only difference is round 2.
//   control:  the same number of extra round-2 searches, worded from the plan's sub-questions instead of the
//             studies the sources name. It also replays off's round 1, so on and control differ only in what
//             round 2 searches for. When the gap check accepts fewer than 3 names, control runs more searches than
//             on, which favours control: the comparison is conservative.
// Arms are scored on the sources select kept (what the writer would see); the baseline on its raw results,
// because it has no select step. Select can drop a result, so this is conservative for our arms.
import type { ModelClient, TaskOptions, ValyuClient, ValyuSearchOptions } from '@research-service/shared';
import { runRetrieval, type RetrievalRun } from '@research-service/research/evals';
import type { Question } from '../questions/schema.ts';
import { identityOf, isStudy } from './identity.ts';
import { recall, resultsOfSource } from './score.ts';

export const BASELINE_OPTIONS: ValyuSearchOptions = { maxNumResults: 10, responseLength: 4000 };
export type ArmName = 'baseline' | 'off' | 'control' | 'on';
export type ArmScore = { found: string[]; missed: string[]; total: number; recall: number; costUsd: number; secs: number };
export type FollowUpFind = { question: string; study: string; searchedFor: string; namedIn: string };

export type QuestionArms = {
  question: string;
  arms: Partial<Record<ArmName, ArmScore>>;
  foundOnlyByFollowUp: FollowUpFind[];
  promptHashes?: RetrievalRun['promptHashes'];
  errors: Partial<Record<ArmName, string>>;
};

const optionsOf = (q: Question): TaskOptions => (q.dateRange ? { dateRange: q.dateRange } : {}) as TaskOptions;
const seconds = (started: number) => (Date.now() - started) / 1000;

function scoreRun(q: Question, run: RetrievalRun, unreachable: Set<string>, extraCostUsd = 0, extraSecs = 0, secs = 0): ArmScore {
  const r = recall(q.expected, run.selection.sources.flatMap(resultsOfSource), unreachable);
  return { ...r, costUsd: run.costUsd.valyu + run.costUsd.model + extraCostUsd, secs: secs + extraSecs };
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
  deps: { valyu: ValyuClient; model: ModelClient; unreachable: Set<string>; arms?: ArmName[] },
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

  let off: RetrievalRun | undefined;
  let offSecs = 0;
  if (want.has('off') || want.has('on') || want.has('control')) await attempt('off', async () => {
    const started = Date.now();
    off = await runRetrieval(q.question, optionsOf(q), { arm: 'off', valyu: deps.valyu, model: deps.model });
    offSecs = seconds(started);
    out.arms.off = scoreRun(q, off, deps.unreachable, 0, 0, offSecs);
    out.promptHashes = off.promptHashes;
  });

  if (want.has('on') && off) await attempt('on', async () => {
    const started = Date.now();
    const on = await runRetrieval(q.question, optionsOf(q), { arm: 'on', valyu: deps.valyu, model: deps.model, replayRound1From: off!.ledger });
    // Round 1 was replayed for free here; the arm's real cost and time include off's round 1.
    out.arms.on = scoreRun(q, on, deps.unreachable, out.arms.off!.costUsd, offSecs, seconds(started));
    out.foundOnlyByFollowUp = followUpFinds(q, out.arms.off!, on);
  });

  if (want.has('control') && off) await attempt('control', async () => {
    const started = Date.now();
    const control = await runRetrieval(q.question, optionsOf(q), { arm: 'control', valyu: deps.valyu, model: deps.model, replayRound1From: off!.ledger });
    out.arms.control = scoreRun(q, control, deps.unreachable, out.arms.off!.costUsd, offSecs, seconds(started));
  });
  return out;
}
