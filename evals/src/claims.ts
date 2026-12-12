/* eslint-disable no-console -- a command-line script */
// The numbers we stand behind in public. Every figure the README, the cost note or the evals page may state is built
// here from the committed run files (never typed by hand), with the run it came from, what it was counted on, who
// counted it, and the one sentence of limits that must sit beside it. A check then refuses prose that states a number
// not in this list, or uses a word we never use for these results.
//   node src/claims.ts                 rebuild claims/numbers.json from the runs
//   node src/claims.ts check <file.md> [--section "<heading text>"]   check prose (whole file, or one section)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LANDMARKS } from './retrieval/tuning-recount.ts';

type Rate = { k: number; n: number };
export type CountedBy = 'code' | 'judge' | 'blind readers' | 'code, hand-checked' | 'Valyu (their figures)';
export type Claim = {
  id: string; statement: string; value: string;
  run: string; countedOn: string; countedBy: CountedBy; limit: string;
  figures: string[]; // every way a number in this claim may be printed
};

/** Words never used for these results. "beats" etc. are allowed only with the like-for-like note beside them. */
export const NEVER_SAY = ['accurate', 'accuracy', 'verified', 'fact-checked', 'fact checked', 'hallucination-free', 'proven', 'guaranteed'];
export const NEEDS_LIKE_FOR_LIKE_NOTE = ['beats', 'outperforms', 'better than', 'worse than'];

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const json = <T>(p: string) => JSON.parse(readFileSync(root(p), 'utf8')) as T;

const pct = (x: number) => [`${Math.round(x * 100)}%`, `${(x * 100).toFixed(1)}%`];
const rateFigures = (r: Rate) => [String(r.k), String(r.n), ...(r.n ? pct(r.k / r.n) : [])];
const usd = (x: number) => [`$${x.toFixed(2)}`, `$${x.toFixed(3)}`];
const ratio = (r: Rate) => `${r.k} of ${r.n}`;

export function buildClaims(): Claim[] {
  const claims: Claim[] = [];
  const add = (c: Omit<Claim, 'figures'>, figures: string[]) => claims.push({ ...c, figures: [...new Set(figures)] });

  const qs = json<{ questionSet: { nQuestions: number; nDev: number; nHeldOut: number; nStudies: number; nReachable: number } }>('site/evals.json').questionSet;
  add({ id: 'question-set', statement: `${qs.nQuestions} questions (${qs.nDev} development, ${qs.nHeldOut} held out) with ${qs.nStudies} expected studies, ${qs.nReachable} reachable by a Valyu search`,
    value: `${qs.nQuestions} / ${qs.nDev} / ${qs.nHeldOut} / ${qs.nStudies} / ${qs.nReachable}`, run: 'questions/questions.json, questions/split.json, questions/reachability.json',
    countedOn: 'the question set', countedBy: 'code',
    limit: 'Written by us, mostly biomedical; not a benchmark and not comparable to any published score.' },
  [qs.nQuestions, qs.nDev, qs.nHeldOut, qs.nStudies, qs.nReachable].map(String));

  type Planted = { model: string; costUsd: number; score: { caught: Rate; falseAlarms: Rate } };
  for (const m of ['opus', 'sonnet', 'haiku']) {
    const s = json<Planted>(`runs/judge-planted-v1-${m}/summary.json`);
    add({ id: `judge-planted-${m}`, statement: `${s.model} as judge caught ${ratio(s.score.caught)} planted faults, with ${ratio(s.score.falseAlarms)} false alarms on clean sentences`,
      value: `${s.score.caught.k}/${s.score.caught.n}; ${s.score.falseAlarms.k}/${s.score.falseAlarms.n}`, run: `evals/runs/judge-planted-v1-${m}`,
      countedOn: '297 sentence–passage pairs (197 with one planted fault, 100 clean)', countedBy: 'code',
      limit: 'Planted faults are single edits to near-verbatim sentences: a floor on difficulty, not a measure of real faults.' },
    [...rateFigures(s.score.caught), ...rateFigures(s.score.falseAlarms), ...usd(s.costUsd)]);
  }

  type Agreement = { n: number; agree: number; kappa: { value: number } };
  type Vs = { judgeRuns: number; sentencesChangedBetweenRuns: Rate; readersFlaggedCaught: Rate; falseAlarmsOnReaderSupported: Rate };
  const labelCounts = (p: string) => {
    const c: Record<string, number> = {};
    for (const l of readFileSync(root(p), 'utf8').split('\n').filter(Boolean)) {
      const label = String((JSON.parse(l) as { label: string | null }).label);
      c[label] = (c[label] ?? 0) + 1;
    }
    return c;
  };
  for (const [set, what, limit] of [
    ['labels-batch1', 'our report sentences (3 tuning questions)', 'Readers are a larger model, not people; the sentences come from tuning questions, not the scored set.'],
    // DeepResearch judged against Valyu's short excerpts (runs/dr-sample1) is deliberately not here: unfair to them, so
    // it is stated nowhere. Its sentences are judged against the full cited pages instead (runs/dr-fullpage-*).
  ] as const) {
    const a = json<Agreement>(`runs/${set}/agreement.json`);
    const v = json<Vs>(`runs/${set}/judge-vs-readers.json`);
    const c = labelCounts(`runs/${set}/labels.jsonl`);
    const labelled = (c.supported ?? 0) + (c.partly ?? 0) + (c.not ?? 0);
    add({ id: `${set}-readers`, statement: `Two blind readers agreed on ${a.agree} of ${a.n} ${what} (kappa ${a.kappa.value.toFixed(2)}); settled labels: ${c.supported ?? 0} supported, ${c.partly ?? 0} partly, ${c.not ?? 0} not`,
      value: `${a.agree}/${a.n}; ${c.supported ?? 0}/${labelled} supported`, run: `evals/runs/${set}`, countedOn: what, countedBy: 'blind readers', limit },
    [String(a.agree), String(a.n), a.kappa.value.toFixed(2), String(c.supported ?? 0), String(c.partly ?? 0), String(c.not ?? 0), String(labelled), ...pct((c.supported ?? 0) / labelled)]);
    add({ id: `${set}-judge`, statement: `The judge, run ${v.judgeRuns} times, changed verdict on ${ratio(v.sentencesChangedBetweenRuns)} sentences; by majority it flagged ${ratio(v.readersFlaggedCaught)} that the readers flagged and ${ratio(v.falseAlarmsOnReaderSupported)} that they called supported`,
      value: `${v.sentencesChangedBetweenRuns.k}/${v.sentencesChangedBetweenRuns.n}; ${v.readersFlaggedCaught.k}/${v.readersFlaggedCaught.n}; ${v.falseAlarmsOnReaderSupported.k}/${v.falseAlarmsOnReaderSupported.n}`,
      run: `evals/runs/${set}`, countedOn: what, countedBy: 'judge', limit },
    [String(v.judgeRuns), ...rateFigures(v.sentencesChangedBetweenRuns), ...rateFigures(v.readersFlaggedCaught), ...rateFigures(v.falseAlarmsOnReaderSupported)]);
  }

  const dr = json<{ nReports: number; completed: number; found: number; expected: number; foundReachable: number; expectedReachable: number; credits: number; medianSecs: number; minSecs: number; maxSecs: number }>('runs/deepresearch-heldout-1/summary.json');
  const hc = json<{ falseMisses: Rate }>('runs/deepresearch-heldout-1/hand-check.json');
  const perReportUsd = 25 * (10 / 1600);
  add({ id: 'deepresearch-heldout', statement: `Valyu DeepResearch (fast) completed ${dr.completed} of ${dr.nReports} held-out questions and cited ${dr.foundReachable} of the ${dr.expectedReachable} expected studies a Valyu search can reach; median ${dr.medianSecs} s a report; ${dr.credits} credits ($${(dr.credits * 10 / 1600).toFixed(2)})`,
    value: `${dr.foundReachable}/${dr.expectedReachable}`, run: 'evals/runs/deepresearch-heldout-1', countedOn: 'the 13 held-out questions',
    countedBy: 'code, hand-checked',
    limit: `Run as an outside benchmark only; it wrote no part of any report. Cost is Valyu's price (${perReportUsd.toFixed(3)} USD a report), not a raw API cost; ${hc.falseMisses.k} of ${hc.falseMisses.n} misses ${hc.falseMisses.k === 1 ? "was" : "were"} false on hand check.` },
  [dr.completed, dr.nReports, dr.foundReachable, dr.expectedReachable, dr.found, dr.expected, dr.credits, dr.medianSecs, dr.minSecs, dr.maxSecs, 25, hc.falseMisses.k, hc.falseMisses.n].map(String)
    .concat(usd(dr.credits * 10 / 1600), usd(perReportUsd), pct(dr.foundReachable / dr.expectedReachable)));

  // Retrieval on the held-out questions: each arm (baseline, off, control, on, loop) run whole, scored by code on what it kept.
  type ArmRow = { found: number; total: number; meanCostUsd: number; meanSecs: number };
  const ho = json<{ arms: Record<string, ArmRow> }>('runs/heldout-1/retrieval.json').arms;
  const onRepeats = ['heldout-1', 'heldout-1-on-r2', 'heldout-1-on-r3'].map((r) => json<{ arms: Record<string, ArmRow> }>(`runs/${r}/retrieval.json`).arms.on!);
  const onFound = onRepeats.map((r) => r.found);
  const [lo, hi] = [Math.min(...onFound), Math.max(...onFound)];
  const nStudies = ho.on!.total;
  const arm = (a: string) => ho[a]!;
  add({ id: 'heldout-retrieval',
    statement: `Expected studies found on 13 held-out questions: one plain search of the question as typed (10 results) ${arm('baseline').found} of ${nStudies}; `
      + `our pipeline without named-study search ${arm('off').found}; with the same number of extra ordinary searches ${arm('control').found}; `
      + `with named-study search ${lo === hi ? lo : `${lo} to ${hi}`} (over ${onRepeats.length} repeats); an agent loop with one search tool ${arm('loop').found}`,
    value: `baseline ${arm('baseline').found}, off ${arm('off').found}, control ${arm('control').found}, on ${lo}-${hi}, loop ${arm('loop').found} of ${nStudies}`,
    run: 'evals/runs/heldout-1, evals/runs/heldout-1-on-r2, evals/runs/heldout-1-on-r3 (research package at 501d63a)',
    countedOn: `the 13 held-out questions, ${nStudies} expected studies, every one reachable by a Valyu search`, countedBy: 'code',
    limit: `${nStudies} studies only, so the intervals of named-study search and the extra-searches control overlap; one repeat for every arm but named-study search; `
      + 'our arms are counted on the sources the pipeline kept, the plain search on its raw results; our questions and our scorer.' },
  [13, nStudies, arm('baseline').found, arm('off').found, arm('control').found, arm('loop').found, ...onFound, onRepeats.length].map(String)
    .concat(...['baseline', 'off', 'control', 'on', 'loop'].map((a) => [...usd(arm(a).meanCostUsd), `${Math.round(arm(a).meanSecs)} s`, String(Math.round(arm(a).meanSecs))])));

  // One run of the deployed service (its own task list only), as the reviewer's key sees each task.
  type Dep = { summary: { taskList?: string; tasks: number; outcomes: Record<string, number>; found: number; expected: number; tasksWithAFailedCheck: number; costUsd: { total: number; max: number }; wallSecs: { median: number } } };
  const dep = json<Dep>('runs/deployed-run-1/scores.json').summary;
  if (!dep.taskList) throw new Error('deployed-run: scores.json must come from one run (score-deployed --tasks)');
  const notDone = Object.entries(dep.outcomes).filter(([o]) => o !== 'complete' && o !== 'complete_partial');
  const notDoneQs = json<{ rows: { question: string; outcome: string }[] }>('runs/deployed-run-1/scores.json').rows
    .filter((r) => r.outcome !== 'complete' && r.outcome !== 'complete_partial').map((r) => r.question);
  if (notDone.length && JSON.stringify(notDoneQs) !== '["q34"]') throw new Error(`deployed-run: the limit names q34 as the one unfinished task, but it was ${notDoneQs.join(', ')}`);
  add({ id: 'deployed-run',
    statement: `One run of ${dep.tasks} tasks on the deployed service: ${dep.outcomes.complete ?? 0} completed and kept ${dep.found} of ${dep.expected} expected studies; ${dep.tasksWithAFailedCheck} failed a code check; $${dep.costUsd.total.toFixed(2)} in all, at most $${dep.costUsd.max.toFixed(2)} a task, median ${Math.round(dep.wallSecs.median)} s`,
    value: `${dep.found}/${dep.expected}; $${dep.costUsd.total.toFixed(2)}`, run: `evals/runs/deployed-run-1 (task views from GET /tasks/<id>; task list ${dep.taskList})`,
    countedOn: `${dep.tasks} development questions (tuning set), one task each`, countedBy: 'code',
    limit: `Development questions the pipeline was tuned on, so not a held-out figure; one run each.${notDone.length ? ` The task that did not complete (${notDone.map(([o, n]) => `${n} ${o}`).join(', ')}) is the invented-drug question, which now ends as a completed "nothing found" result.` : ''}` },
  [dep.tasks, dep.outcomes.complete ?? 0, dep.found, dep.expected, dep.tasksWithAFailedCheck, Math.round(dep.wallSecs.median)].map(String)
    .concat(usd(dep.costUsd.total), usd(dep.costUsd.max), pct(dep.found / dep.expected)));

  // The same run, per task: spend and work, from the task views and each task's ledger steps exported from the deployed store.
  type DepWork = { summary: { completedCostUsd: { mean: number; min: number; max: number }; computeUsd: { mean: number };
    steps: { tasks: number; searchesMean: number; modelCallsMean: number; paidCalls: number; paidCallsRetried: number } } };
  const work = json<DepWork>('runs/deployed-run-1/scores.json').summary;
  const c = work.completedCostUsd, st = work.steps;
  add({ id: 'deployed-run-per-task',
    statement: `Per task on the same run: $${c.mean.toFixed(3)} mean for a completed task ($${c.min.toFixed(3)} to $${c.max.toFixed(3)}); worker compute $${work.computeUsd.mean.toFixed(4)} mean; `
      + `${st.searchesMean.toFixed(0)} searches and ${st.modelCallsMean.toFixed(1)} model calls mean; ${st.paidCallsRetried} of ${st.paidCalls} paid calls needed a retry`,
    value: `$${c.mean.toFixed(3)} mean; ${st.paidCallsRetried}/${st.paidCalls} retried`, run: `evals/runs/deployed-run-1 (views, and ledger steps from agents/handoff/evals-deployed/steps.json)`,
    countedOn: `${st.tasks} tasks, one run`, countedBy: 'code',
    limit: 'Development questions, one run, 4 tasks at a time; compute is our estimate from active seconds at the Cloud Run price, not a bill.' },
  [st.tasks, st.paidCalls, st.paidCallsRetried, Math.round(st.searchesMean), Math.round(st.modelCallsMean), st.modelCallsMean.toFixed(1), st.modelCallsMean.toFixed(2)].map(String)
    .concat(usd(c.mean), usd(c.min), usd(c.max), [`$${work.computeUsd.mean.toFixed(4)}`]));

  // The same run's ledger against the providers' receipts (apps/api/scripts/reconcile-costs.mjs on the run's 20 tasks).
  const rec = readFileSync(root('runs/deployed-run-1/reconcile.txt'), 'utf8');
  const ri = json<{ commit: string; valyuUsd: number; modelUsd: number; created: number }>('runs/deployed-run-1/run-info.json');
  const num = (re: RegExp) => Number(re.exec(rec)?.[1]);
  const recV = num(/Valyu \$([\d.]+)/), recA = num(/Anthropic \$([\d.]+)/), recTasks = num(/^tasks (\d+)/m), recPaid = num(/with receipts (\d+)/), recTx = num(/tx ids (\d+)/);
  if (!/no problems/.test(rec) || recTasks !== ri.created) throw new Error('deployed-run-receipts: the reconcile found problems or covered another task list');
  const toCent = (x: number) => Math.round(x * 100);
  if (toCent(recV) !== toCent(ri.valyuUsd) || toCent(recA) !== toCent(ri.modelUsd)) throw new Error('deployed-run-receipts: receipts and ledger totals differ by a cent or more');
  add({ id: 'deployed-run-receipts',
    statement: `On the same run, the ledger matches the providers' receipts to the cent: Valyu $${recV.toFixed(2)} over ${recTx} transaction ids, Anthropic $${recA.toFixed(2)}, ${recPaid} paid calls, each with a receipt`,
    value: `$${recV.toFixed(2)} + $${recA.toFixed(2)}; ${recPaid} receipts`, run: 'evals/runs/deployed-run-1/reconcile.txt (apps/api/scripts/reconcile-costs.mjs), run-info.json',
    countedOn: `${recTasks} tasks, one run on ${ri.commit}`, countedBy: 'code',
    limit: 'Receipts are what each provider returned per call (Valyu tx id and cost, Anthropic token usage priced at list); not an invoice.' },
  [recTasks, recPaid, recTx].map(String).concat(usd(recV), usd(recA)));

  // The writer's input bound: characters per token assumed, against Haiku's measured ratio on saved evidence.
  const ct = JSON.parse(readFileSync(root('../packages/providers/measurements/haiku-chars-per-token.json'), 'utf8')) as { samples: { charsPerToken: number }[] };
  const assumed = Number(/HAIKU_CHARS_PER_TOKEN = ([\d.]+)/.exec(readFileSync(root('../packages/providers/src/anthropic-client.ts'), 'utf8'))?.[1]);
  const ratios = ct.samples.map((x) => x.charsPerToken);
  add({ id: 'chars-per-token',
    statement: `The input bound counts ${assumed} characters a token; on ${ratios.length} saved evidence samples Haiku used ${Math.min(...ratios)} to ${Math.max(...ratios)} characters a token`,
    value: `${assumed} < ${Math.min(...ratios)}`, run: 'packages/providers/measurements/haiku-chars-per-token.json (scripts/count-tokens.mjs, the free token-count endpoint)',
    countedOn: `${ratios.length} samples of saved Valyu evidence`, countedBy: 'code',
    limit: 'Measured on our saved evidence; text unlike it (dense tables, other scripts) can tokenise differently.' },
  [assumed, ratios.length, Math.min(...ratios), Math.max(...ratios), 3].map(String));

  // The writer's report shape, old against new, read blind (src/writer/compare.ts). Each support figure names its reader
  // instrument: 'passages' shows a reader only the cited passages' text; 'sources' adds each passage's line from the
  // report's own Sources list (title, venue, year), as the page shows it beside the citation. Never compare across them.
  type Share = { supported: number; n: number };
  type Paired = { n: number; diffNewMinusOld: number; range: [number, number] };
  type Tally = { judge: { old: Share; new: Share; pairedByQuestion: Paired }; readers?: { old: Share; new: Share; pairedByQuestion: Paired }; shape?: { new: number; old: number; tie: number; unanswered: number }; perArm: Record<'old' | 'new', { meanCostUsd: number; meanSecs: number }> };
  const instrumentOf = (run: string) => json<{ instrument?: string }>(`runs/${run}/plan.json`).instrument ?? 'passages';
  const shareFigs = (s: Share) => rateFigures({ k: s.supported, n: s.n });
  const pts = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x * 100))}`;
  const pairFigs = (p: Paired) => [pts(p.diffNewMinusOld), pts(p.range[0]), pts(p.range[1]), String(Math.round(Math.abs(p.diffNewMinusOld) * 100)), String(Math.round(Math.abs(p.range[0]) * 100)), String(Math.round(Math.abs(p.range[1]) * 100)), String(p.n)];
  const p100 = (s: Share) => Math.round((s.supported / s.n) * 100);

  const w4 = json<Tally>('runs/w4-shape-1/tally.json'), w4r = w4.readers!, w4i = instrumentOf('w4-shape-1');
  add({ id: 'writer-first-w4',
    statement: `On the first version of the new report shape, blind readers under the ${w4i} instrument marked ${w4r.old.supported} of ${w4r.old.n} old-shape sentences supported (${p100(w4r.old)}%) against ${w4r.new.supported} of ${w4r.new.n} new-shape sentences (${p100(w4r.new)}%); paired by question ${pts(w4r.pairedByQuestion.diffNewMinusOld)} point${Math.abs(Math.round(w4r.pairedByQuestion.diffNewMinusOld * 100)) === 1 ? "" : "s"} (${pts(w4r.pairedByQuestion.range[0])} to ${pts(w4r.pairedByQuestion.range[1])})`,
    value: `${p100(w4r.old)}% / ${p100(w4r.new)}%`, run: 'evals/runs/w4-shape-1 (tally.json; readers in w4-shape-1-readers)',
    countedOn: `a seeded sample of about 150 sentences per shape, ${w4r.pairedByQuestion.n} tuning questions × 2 repeats, instrument ${w4i}`, countedBy: 'blind readers',
    limit: 'The passages instrument showed readers only the cited passages, not the source line the page prints beside each citation, so sentences naming a study\'s title, venue or year could not be supported from what the reader saw; the new shape named them far more. The sources instrument was added for that, and later rounds use it; figures from the two instruments are never compared.' },
  [...shareFigs(w4r.old), ...shareFigs(w4r.new), ...pairFigs(w4r.pairedByQuestion), w4i]);

  const sp = w4.shape!;
  add({ id: 'writer-shape-preference',
    statement: `Asked which of two reports better serves a scientist, with each pair shown in both orders, a blind reader preferred the new shape for ${sp.new} of ${sp.new + sp.old + sp.tie} answered questions (old ${sp.old}, tie ${sp.tie}; ${sp.unanswered} not answered)`,
    value: `${sp.new}/${sp.new + sp.old + sp.tie}`, run: 'evals/runs/w4-shape-1 (tally.json shape)',
    countedOn: `${sp.new + sp.old + sp.tie + sp.unanswered} report pairs (10 tuning questions × 2 repeats), a win only when both orders agree`, countedBy: 'blind readers',
    limit: 'Measured on the first version of the new shape, by blind readers against our own rubric (answer first, studies easy to compare, gaps stated); the reader model declined the reads for one question.' },
  [sp.new, sp.old, sp.tie, sp.unanswered, sp.new + sp.old + sp.tie].map(String));

  const supportClaim = (id: string, run: string, what: string, extraLimit: string) => {
    const t = json<Tally>(`runs/${run}/tally.json`), s = t.judge, i = instrumentOf(run), c = t.perArm;
    add({ id,
      statement: `${what}: blind readers under the ${i} instrument marked ${s.old.supported} of ${s.old.n} old-shape sentences supported (${p100(s.old)}%) and ${s.new.supported} of ${s.new.n} new-shape sentences (${p100(s.new)}%); paired by question ${pts(s.pairedByQuestion.diffNewMinusOld)} point${Math.abs(Math.round(s.pairedByQuestion.diffNewMinusOld * 100)) === 1 ? "" : "s"} (${pts(s.pairedByQuestion.range[0])} to ${pts(s.pairedByQuestion.range[1])}), so no worse, not shown better. The new shape cost $${c.new.meanCostUsd.toFixed(4)} and ${Math.round(c.new.meanSecs)} s a report against $${c.old.meanCostUsd.toFixed(4)} and ${Math.round(c.old.meanSecs)} s`,
      value: `${p100(s.old)}% / ${p100(s.new)}%`, run: `evals/runs/${run} (tally.json; labels in ${run}-readers)`,
      countedOn: `every sentence of ${s.pairedByQuestion.n} tuning questions, both shapes, instrument ${i}`, countedBy: 'blind readers',
      limit: `One reader on every sentence, a second on a seeded 30% and a third on their splits; tuning questions the writer was shaped on. ${extraLimit}` },
    [...shareFigs(s.old), ...shareFigs(s.new), ...pairFigs(s.pairedByQuestion), i, ...usd(c.new.meanCostUsd), ...usd(c.old.meanCostUsd), `$${c.new.meanCostUsd.toFixed(4)}`, `$${c.old.meanCostUsd.toFixed(4)}`, String(Math.round(c.new.meanSecs)), String(Math.round(c.old.meanSecs)), ...usd(c.new.meanCostUsd - c.old.meanCostUsd)]);
  };
  supportClaim('writer-round-3', 'w4c-r3', 'Writer round 3, five tuning questions', 'Five questions only.');
  supportClaim('writer-full-set', 'w4c-full', 'The writer\'s final prompt on ten tuning questions', 'One repeat per question; held-out support is measured once, after the shape is final.');

  // The report checker's "numbers not found" flags on the full set (src/writer/number-flags.ts).
  type Flags = { flags: number; sentencesFlagged: number; perQuestion: Record<string, { flags: number }> };
  const nf = json<Record<'old' | 'new', Flags>>('runs/w4c-full/number-flags.json');
  const nfSent = json<Tally>('runs/w4c-full/tally.json').perArm as unknown as Record<'old' | 'new', { sentences: number }>;
  const [topQ, topN] = Object.entries(nf.new.perQuestion).sort((a, b) => b[1].flags - a[1].flags)[0]!.map((x) => (typeof x === 'string' ? x.replace(/-A-r1$/, '') : x.flags)) as [string, number];
  add({ id: 'writer-number-flags',
    statement: `On the ten-question full set, the report checker flagged a number it could not find in the cited passages ${nf.old.flags} times in ${nf.old.sentencesFlagged} of ${nfSent.old.sentences} old-shape sentences and ${nf.new.flags} times in ${nf.new.sentencesFlagged} of ${nfSent.new.sentences} new-shape sentences; ${topN} of the new shape's ${nf.new.flags} are in one question (${topQ})`,
    value: `old ${nf.old.flags} / new ${nf.new.flags}`, run: 'evals/runs/w4c-full (number-flags.json)',
    countedOn: 'the full-set reports of both shapes, one repeat of ten tuning questions', countedBy: 'code',
    limit: 'A flag is a check for a reader, not a proven error: a number can be right and sit in another passage or a trial\'s name. Tuning questions; one repeat.' },
  [nf.old.flags, nf.old.sentencesFlagged, nfSent.old.sentences, nf.new.flags, nf.new.sentencesFlagged, nfSent.new.sentences, topN, topQ].map(String));

  // The writer's effort split: the old shape at default effort against effort low, same evidence, read blind.
  const ef = json<Tally>('runs/w4-effort-1/tally.json'), efi = instrumentOf('w4-effort-1');
  add({ id: 'writer-effort-split',
    statement: `With the old report shape, blind readers under the ${efi} instrument marked ${ef.judge.old.supported} of ${ef.judge.old.n} sentences supported at the default effort (${p100(ef.judge.old)}%) and ${ef.judge.new.supported} of ${ef.judge.new.n} at effort low (${p100(ef.judge.new)}%), ${p100(ef.judge.old) - p100(ef.judge.new)} points lower; effort low cost $${ef.perArm.new.meanCostUsd.toFixed(4)} and ${Math.round(ef.perArm.new.meanSecs)} s a report against $${ef.perArm.old.meanCostUsd.toFixed(4)} and ${Math.round(ef.perArm.old.meanSecs)} s`,
    value: `${p100(ef.judge.old)}% / ${p100(ef.judge.new)}%`, run: 'evals/runs/w4-effort-1 (tally.json; labels in w4-effort-1-readers)',
    countedOn: `every sentence of ${ef.judge.pairedByQuestion.n} tuning questions, instrument ${efi}`, countedBy: 'blind readers',
    limit: `${ef.judge.pairedByQuestion.n} questions only (paired ${pts(ef.judge.pairedByQuestion.diffNewMinusOld)} points, ${pts(ef.judge.pairedByQuestion.range[0])} to ${pts(ef.judge.pairedByQuestion.range[1])})), too few to call it by our rule; old shape only.` },
  [...shareFigs(ef.judge.old), ...shareFigs(ef.judge.new), String(p100(ef.judge.old) - p100(ef.judge.new)), ...pairFigs(ef.judge.pairedByQuestion), efi,
    ...usd(ef.perArm.new.meanCostUsd), ...usd(ef.perArm.old.meanCostUsd), String(Math.round(ef.perArm.new.meanSecs)), String(Math.round(ef.perArm.old.meanSecs))]);

  // The Task 3 example and counter-case, chosen by the rule committed before looking (runs/task3-example/RULE.md).
  type ExArm = { foundOf: string; costUsd: number; secs: number; found: string[] };
  type Ex = { id: string; off: ExArm; on: ExArm; control: ExArm };
  const ex = json<{ example: Ex; counter: Ex }>('runs/task3-example/example.json');
  const exLine = (e: Ex) => (['off', 'on', 'control'] as const).map((a) => `${a} ${e[a].foundOf} ($${e[a].costUsd.toFixed(3)}, ${e[a].secs} s)`).join(', ');
  const exFigs = (e: Ex) => (['off', 'on', 'control'] as const).flatMap((a) => [...e[a].foundOf.split(' of '), ...usd(e[a].costUsd), String(e[a].secs), `${e[a].secs} s`]);
  add({ id: 'task3-example',
    statement: `Example ${ex.example.id}: ${exLine(ex.example)}. Counter-case ${ex.counter.id}: ${exLine(ex.counter)}`,
    value: `${ex.example.id} on ${ex.example.on.foundOf}; ${ex.counter.id} on ${ex.counter.on.foundOf}`, run: 'evals/runs/task3-example (example.json, from evals/runs/heldout-1)',
    countedOn: 'one held-out question each, first run of each arm, chosen by the rule in RULE.md (committed before looking)', countedBy: 'code',
    limit: 'Two questions, one run each: they show the mechanism and its limit, not a rate. In the example the extra-searches control found the study too.' },
  [...exFigs(ex.example), ...exFigs(ex.counter)]);

  // The live crash checks: a worker killed mid-task on the deployed service (src/run/crash-checks.ts).
  const crashes = json<{ taskId: string; viewValid: boolean; simulateFailure: string | null; status: string; outcome: string | null; generations: number; possiblyChargedUsd: number; checkPassed: boolean }[]>('runs/deployed-crash/summary.json');
  const recovered = crashes.filter((x) => x.simulateFailure === 'worker_crash' && x.viewValid && x.checkPassed && x.status === 'completed' && x.outcome === 'complete' && x.generations === 2 && x.possiblyChargedUsd > 0);
  add({ id: 'deployed-crash',
    statement: `${recovered.length} of ${crashes.length} tasks whose worker was killed mid-task on the deployed service completed under a second lease, with the cut call shown as possibly charged ($${Math.min(...crashes.map((x) => x.possiblyChargedUsd)).toFixed(3)} to $${Math.max(...crashes.map((x) => x.possiblyChargedUsd)).toFixed(3)})`,
    value: `${recovered.length}/${crashes.length}`, run: `evals/runs/deployed-crash (task ids ${crashes.map((x) => x.taskId).join(', ')})`,
    countedOn: `${crashes.length} live checks, simulateFailure worker_crash`, countedBy: 'code',
    limit: 'The kill is triggered by a flag (a hard exit after a paid call), not a real outage; three checks over three versions of the service.' },
  [recovered.length, crashes.length, 2].map(String).concat(...crashes.map((x) => usd(x.possiblyChargedUsd))));

  // Store transactions on the 20-task run, from the worker's "run: done" log lines (exported from the deployment's logs).
  const done = json<{ taskId: string; txCount: number; txRetries: number; txMaxAttempts: number }[]>('runs/deployed-run-1/worker-run-done.json');
  const tx = done.reduce((n, x) => n + x.txCount, 0), txRetried = done.reduce((n, x) => n + x.txRetries, 0);
  add({ id: 'deployed-run-store-tx',
    statement: `${txRetried} of ${tx} Firestore transactions were retried during the run (${done.length} finished worker runs, at most ${Math.max(...done.map((x) => x.txMaxAttempts))} attempt each)`,
    value: `${txRetried}/${tx}`, run: 'evals/runs/deployed-run-1/worker-run-done.json (the worker\'s run: done log lines)',
    countedOn: `${done.length} worker runs: the 20 tasks, a smoke task and the crash task's deliveries`, countedBy: 'code',
    limit: 'Four tasks at a time; contention at higher load is measured only in the emulator tests.' },
  [txRetried, tx, done.length].map(String).concat([tx.toLocaleString('en-GB')]));

  // How DeepResearch's 13 held-out reports are built, counted by code (src/outside/deepresearch-shape.ts).
  const sh = json<{ reports: number; withTable: number; sources: number; sourcesWithExcerpt: number; sourcesWithDeepLink: number; sourcesWithTextFragment: number; sentences: number; sentencesUncited: number }>('runs/deepresearch-heldout-1/shape.json');
  add({ id: 'deepresearch-shape',
    statement: `Of Valyu DeepResearch's ${sh.reports} held-out reports, ${sh.withTable} carry a Markdown table; ${sh.sourcesWithExcerpt} of their ${sh.sources} sources come with an excerpt and ${sh.sourcesWithDeepLink} with a link to the passage itself (${sh.sourcesWithTextFragment} text fragments, ${sh.sourcesWithDeepLink - sh.sourcesWithTextFragment} PDF search links); ${sh.sentencesUncited} of ${sh.sentences} report sentences cite nothing`,
    value: `${sh.withTable}/${sh.reports}; ${sh.sourcesWithExcerpt}/${sh.sources}; ${sh.sentencesUncited}/${sh.sentences}`, run: 'evals/runs/deepresearch-heldout-1 (shape.json)',
    countedOn: `their ${sh.reports} reports on the held-out questions, fast mode`, countedBy: 'code',
    limit: 'Our sentence split (headings, tables and the closing Sources list are not sentences); one run in their fast mode; a table is counted by its Markdown, not by what it compares.' },
  [sh.reports, sh.withTable, sh.sources, sh.sourcesWithExcerpt, sh.sourcesWithDeepLink, sh.sourcesWithTextFragment, sh.sourcesWithDeepLink - sh.sourcesWithTextFragment, sh.sentences, sh.sentencesUncited].map(String)
    .concat(pct(sh.sentencesUncited / sh.sentences)));

  const rel = json<{ passed: boolean; fired: boolean }[]>('runs/reliability.json');
  const passed = rel.filter((r) => r.passed).length;
  add({ id: 'fault-rows', statement: `${passed} of ${rel.length} injected faults ended in their expected outcome`, value: `${passed}/${rel.length}`,
    run: 'evals/runs/reliability.json (from evals/runs/fault-tests.json)', countedOn: 'one test per fault row, each proving its fault fired', countedBy: 'code',
    limit: 'Faults are injected against fakes and the Firestore emulator, not the deployed service.' },
  [String(passed), String(rel.length)]);

  // The research package's tuning experiments, recounted from their run folders (src/retrieval/tuning-recount.ts).
  type Row = { question: string; arm: string; repeat: number; found: number; total: number; foundIds: string[] };
  const tr = json<Record<string, Row[]>>('runs/tuning-recount/rows.json');
  const sum = (rows: Row[], k: 'found' | 'total') => rows.reduce((n, r) => n + r[k], 0);
  const pick = (e: string, arm: string, repeat?: number, q?: string) => tr[e]!.filter((r) => r.arm === arm && (repeat === undefined || r.repeat === repeat) && (q === undefined || r.question === q));
  const perRepeat = (e: string, arm: string) => [...new Set(pick(e, arm).map((r) => r.repeat))].sort().map((k) => sum(pick(e, arm, k), 'found'));
  const both = (e: string, arm: string) => ({ found: sum(pick(e, arm), 'found'), total: sum(pick(e, arm), 'total') });
  const span = (xs: number[]) => (Math.min(...xs) === Math.max(...xs) ? `${xs[0]}` : `${Math.min(...xs)} to ${Math.max(...xs)}`);
  const TUNING_LIMIT = 'Tuning set: the questions these choices were tuned on, so the figures favour the chosen settings; key records and landmark studies named by us before the runs; our scorer.';
  const tuning = (id: string, e: string, statement: string, value: string, countedOn: string, figures: (string | number)[], extra = '') =>
    add({ id, statement, value, run: `packages/research/experiments/runs/${e} (recounted in evals/runs/tuning-recount)`, countedOn, countedBy: 'code', limit: `${TUNING_LIMIT}${extra}` }, figures.map(String));

  const e3 = { model: both('e3', 'model'), code: both('e3', 'code'), named: both('e3', 'named'), titles: both('e3', 'titles') };
  tuning('tuning-e3-e12', 'e3', `Key studies kept over two repeats: families chosen by the model ${e3.model.found}, fixed by code ${e3.code.found}, plus named-study search ${e3.named.found}, plus title search ${e3.titles.found}, each of ${e3.named.total}`,
    `${e3.model.found} / ${e3.code.found} / ${e3.named.found} / ${e3.titles.found} of ${e3.named.total}`, '10 tuning questions × 2 repeats', [e3.model.found, e3.code.found, e3.named.found, e3.titles.found, e3.named.total]);
  const e14 = { a: both('e14', 'named12'), b: both('e14', 'named14') };
  tuning('tuning-e14', 'e14', `The revised named-study search kept ${e14.b.found} of ${e14.b.total} key studies over two repeats, against ${e14.a.found} before`, `${e14.b.found} vs ${e14.a.found} of ${e14.b.total}`,
    '10 tuning questions × 2 repeats, replayed offline from saved searches', [e14.a.found, e14.b.found, e14.b.total], ' Replayed offline from saved searches.');
  const e15 = { named: both('e15b', 'named14'), titles: both('e15b', 'titles15b'), both: both('e15b', 'both15c') };
  tuning('tuning-e15bc', 'e15b', `Named-study search plus title search kept ${e15.both.found} of ${e15.both.total} key studies over two repeats, against ${e15.named.found} for named-study search alone and ${e15.titles.found} for title search alone`,
    `${e15.both.found} vs ${e15.named.found} vs ${e15.titles.found} of ${e15.both.total}`, '10 tuning questions × 2 repeats, replayed offline from saved searches',
    [e15.both.found, e15.named.found, e15.titles.found, e15.both.total], ' Replayed offline from saved searches.');
  const e10 = { A: perRepeat('e10', 'A'), B: perRepeat('e10', 'B'), C: perRepeat('e10', 'C') };
  const e10n = sum(pick('e10', 'A', 1), 'total');
  tuning('tuning-e10', 'e10', `Key studies kept per run, of ${e10n}: the fixed pipeline ${span(e10.A)} over ${e10.A.length} repeats, an agent loop with one search tool ${span(e10.B)} over ${e10.B.length}, the model with no search plan ${span(e10.C)} over ${e10.C.length}`,
    `A ${span(e10.A)}, B ${span(e10.B)}, C ${span(e10.C)} of ${e10n}`, '10 tuning questions, full runs', [...e10.A, ...e10.B, ...e10.C, e10n]);
  const q41 = (arm: string) => perRepeat('e16', arm).map((_, i) => sum(pick('e16', arm, i + 1, 'q41'), 'found'));
  const q41n = sum(pick('e16', 'base', 1, 'q41'), 'total');
  tuning('tuning-e16', 'e16', `Patent search by title kept ${span(q41('patents'))} of q41's ${q41n} patents in each repeat, against ${span(q41('base'))} without it`, `${span(q41('patents'))} vs ${span(q41('base'))} of ${q41n}`,
    'q41, 2 repeats', [...q41('patents'), ...q41('base'), q41n]);
  const landmarkNames = new Set(Object.values(LANDMARKS).flatMap((m) => Object.keys(m)));
  const e18 = (arm: string) => {
    const rows = pick('e18', arm, 1);
    const lmTotal = rows.reduce((n, r) => n + Object.keys(LANDMARKS[r.question] ?? {}).length, 0);
    const lm = rows.reduce((n, r) => n + r.foundIds.filter((i) => landmarkNames.has(i)).length, 0);
    return { records: sum(rows, 'found') - lm, recordsTotal: sum(rows, 'total') - lmTotal, landmarks: lm, lmTotal };
  };
  const deep = e18('deep'), today = e18('today');
  const LANDMARK_TOTAL = deep.lmTotal;
  tuning('tuning-e18', 'e18', `Deeper searches (15 papers, 10 web, 6 trials, 9 patents) kept ${deep.records} of ${deep.recordsTotal} key studies and ${deep.landmarks} of ${LANDMARK_TOTAL} landmarks, against ${today.records} and ${today.landmarks} today`,
    `${deep.records} vs ${today.records} of ${deep.recordsTotal}; ${deep.landmarks} vs ${today.landmarks} of ${LANDMARK_TOTAL}`, '11 tuning questions and q41, one repeat',
    [deep.records, today.records, deep.recordsTotal, deep.landmarks, today.landmarks, LANDMARK_TOTAL, 15, 10, 6, 9], ' One repeat; cost per arm was printed by the run script, not saved, so it is not stated here.');
  const e19 = (arm: string) => {
    const qs = [...new Set(pick('e19', arm).map((r) => r.question))];
    let worst = 0, flips = 0, union = 0, total = 0;
    for (const q of qs) {
      const [a, b] = [pick('e19', arm, 1, q)[0]!, pick('e19', arm, 2, q)[0]!];
      worst += Math.min(a.found, b.found); total += a.total;
      const u = new Set([...a.foundIds, ...b.foundIds]); union += u.size;
      for (const i of u) if (a.foundIds.includes(i) !== b.foundIds.includes(i)) flips++;
    }
    return { worst, total, flips, union, n: qs.length };
  };
  const one = e19('one'), two = e19('two');
  tuning('tuning-e19', 'e19', `Worse of two repeats: ${two.worst} of ${two.total} key studies with two wordings per planned search against ${one.worst} with one; studies kept in one repeat but not the other: ${two.flips} of ${two.union} against ${one.flips} of ${one.union}`,
    `worst ${two.worst} vs ${one.worst} of ${one.total}; flips ${two.flips}/${two.union} vs ${one.flips}/${one.union}`, `${one.n} tuning questions × 2 repeats`,
    [one.worst, two.worst, one.total, one.flips, one.union, two.flips, two.union, one.n]);
  const A = [1, 2, 3].map((k) => new Set(pick('e10', 'A', k).flatMap((r) => r.foundIds.map((i) => `${r.question}:${i}`))));
  let vFlips = 0, vPairs = 0;
  for (const [x, y] of [[0, 1], [0, 2], [1, 2]] as const) {
    const u = new Set([...A[x]!, ...A[y]!]); vPairs += u.size;
    for (const i of u) if (A[x]!.has(i) !== A[y]!.has(i)) vFlips++;
  }
  tuning('tuning-variance', 'e10', `Run to run, the fixed pipeline kept a key study in one repeat but not another ${vFlips} times in ${vPairs} pairwise chances`, `${vFlips} of ${vPairs}`,
    '10 tuning questions × 3 repeats (arm A), each pair of repeats', [vFlips, vPairs]);
  return claims;
}

const NUMBER = /\$?\d[\d,]*(?:\.\d+)?%?/g;
const IGNORED = (tok: string) => /^(19|20)\d\d$/.test(tok) || /^\d$/.test(tok); // years, single digits (lists, "one of")

/** Problems with a piece of prose: numbers no claim holds, words we never use, and comparisons without the note. */
export function checkProse(text: string, claims: Claim[]): string[] {
  const allowed = new Set(claims.flatMap((c) => c.figures.map((f) => f.replace(/,/g, ''))));
  const problems: string[] = [];
  for (const tok of new Set(text.match(NUMBER) ?? [])) {
    const t = tok.replace(/,/g, '');
    if (!IGNORED(t) && !allowed.has(t)) problems.push(`number not in claims/numbers.json: ${tok}`);
  }
  const lower = text.toLowerCase();
  for (const w of NEVER_SAY) if (new RegExp(`\\b${w}\\b`).test(lower)) problems.push(`word we never use: "${w}"`);
  for (const w of NEEDS_LIKE_FOR_LIKE_NOTE) {
    if (new RegExp(`\\b${w}\\b`).test(lower) && !/like for like|like-for-like/.test(lower)) problems.push(`"${w}" without a like-for-like note`);
  }
  return problems;
}

/** The text under a Markdown heading, up to the next heading of the same or higher level. */
export function section(markdown: string, heading: string): string | null {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => /^#+\s/.test(l) && l.replace(/^#+\s*/, '').trim().toLowerCase() === heading.toLowerCase());
  if (start < 0) return null;
  const level = /^#+/.exec(lines[start]!)![0].length;
  const end = lines.findIndex((l, i) => i > start && /^#+\s/.test(l) && /^#+/.exec(l)![0].length <= level);
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv[2] === 'check') {
    const file = process.argv[3]!;
    const s = process.argv.indexOf('--section');
    const md = readFileSync(file, 'utf8');
    const text = s > 0 ? section(md, process.argv[s + 1]!) : md;
    if (text === null) throw new Error(`no section "${process.argv[s + 1]}" in ${file}`);
    const problems = checkProse(text, json<{ claims: Claim[] }>('claims/numbers.json').claims);
    console.log(problems.length ? problems.join('\n') : 'ok: every number is in claims/numbers.json');
    if (problems.length) process.exitCode = 1;
  } else {
    writeFileSync(root('claims/numbers.json'), JSON.stringify({ about: 'Built by evals/src/claims.ts from the committed runs. Every public number appears here with its run, what it was counted on, who counted it, and the limit that must sit beside it.', neverSay: NEVER_SAY, needsLikeForLikeNote: NEEDS_LIKE_FOR_LIKE_NOTE, claims: buildClaims() }, null, 1) + '\n');
    console.log('claims/numbers.json rebuilt');
  }
}
