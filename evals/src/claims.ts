/* eslint-disable no-console -- a command-line script */
// The numbers we stand behind in public. Every figure the README, the cost note or the evals page may state is built
// here from the committed run files (never typed by hand), with the run it came from, what it was counted on, who
// counted it, and the one sentence of limits that must sit beside it. A check then refuses prose that states a number
// not in this list, or uses a word we never use for these results.
//   node src/claims.ts                 rebuild claims/numbers.json from the runs
//   node src/claims.ts check <file.md> [--section "<heading text>"]   check prose (whole file, or one section)
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANDMARKS } from './retrieval/tuning-recount.ts';
import { ASSUMED, scaling, type ScalingInputs } from './scaling.ts';
import { wilson } from './stats.ts';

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

/**
 * Claims whose figures are read from a committed count (or hand read) whose raw runs are not in the repository: each
 * one's limit says so, and what the figures were read from. Raw runs stay out when they hold sources' passages or
 * held-out content.
 */
const RAW_NOT_HERE: { ids: string[]; note: string }[] = [
  { ids: ['deployed-run', 'deployed-run-per-task', 'scaling-arithmetic'],
    note: 'Raw run not in the repository: the task views and ledger steps exported from the deployed service (the views carry sources\' passages). The figures are read from the committed files named in run, which src/run/score-deployed.ts and src/run/scaling-inputs.ts made from them.' },
  { ids: ['deployed-run-receipts'],
    note: 'Raw run not in the repository: the ledger steps and provider receipts the reconciliation compared. The figures are read from its committed output, reconcile.txt, and run-info.json.' },
  { ids: ['deployed-crash'],
    note: 'Raw run not in the repository: the three tasks\' views and ledger steps. The figures are read from the committed summary.json, which src/run/crash-checks.ts made from them.' },
  { ids: ['heldout-writer', 'heldout-studies-cited', 'heldout-report-checks', 'heldout-after-table-fix', 'heldout-shipped', 'heldout-w10'],
    note: 'Raw runs not in the repository: the held-out reports and their saved evidence (held-out content and sources\' passages). The figures are read from the committed counts, readers\' labels and hand reads named in run, made from them by src/writer/heldout-score.ts and src/writer/number-flags.ts.' },
  { ids: ['writer-number-flags'],
    note: 'Raw runs not in the repository: the W4c reports and their saved evidence (sources\' passages). The figures are read from the committed number-flags.json, which src/writer/number-flags.ts made from them.' },
  { ids: ['writer-model-choice'],
    note: 'Raw runs not in the repository: the E11 reports and their saved evidence (sources\' passages). The code counts are read from the committed code.json, which src/writer/e11.ts made from them.' },
  { ids: ['writer-w7', 'writer-left-out', 'writer-w8', 'writer-flag-variance'],
    note: 'The full writer runs are not in the repository (sources\' passages). Slim copies holding what the count reads are in evals/runs/writer-slim, and a test recounts the committed code.json from them with src/writer/w7-counts.ts.' },
  { ids: ['writer-w10'],
    note: 'The full writer runs are not in the repository (sources\' passages). Slim copies holding what the count reads are in evals/runs/writer-slim, and a test recounts the flags and re-asks in code.json from them; own reports cited is the writer experiment\'s own count, not recounted here.' },
  { ids: ['writer-label-check'],
    note: 'Raw reports not in the repository: the saved writer runs and task views the count read (sources\' passages). The figures are read from the committed code.json, which src/writer/label-check.ts made from them; the research package\'s own script, written separately from the same definitions, gives the same rows.' },
  { ids: ['retrieval-e23'],
    note: 'Raw runs not in the repository: the E23 runs before and after (sources\' passages). The figures are recounted from the rows of the committed score-summary.json, which the research package\'s score.ts made from them.' },
  { ids: ['heldout-readers'],
    note: 'Raw verdicts not in the repository: the three readers\' verdicts quote sources\' passages. The figures are read from the committed agreement.json, counted from them; the committed labels.jsonl rebuilds from them exactly.' },
  { ids: ['writer-subgroup-check'],
    note: 'Raw reports not in the repository: the saved writer runs and task views the count read (sources\' passages). The figures are read from the committed code.json, which src/writer/subgroup-check.ts made from them; a second script, written separately from the same definitions and not committed, fires on the same sentences.' },
  { ids: ['writer-reask-numbers'],
    note: 'Raw runs not in the repository: the W4 and W4b writer runs (sources\' passages). The figures are read from the committed code.json counted from them.' },
  { ids: ['retrieval-preprints'],
    note: 'Raw runs not in the repository: the research package\'s E20 summaries (they hold source titles). The figures are read from the committed code.json, which src/retrieval/e20-counts.ts made from them.' },
  { ids: ['retrieval-e21', 'retrieval-e22'],
    note: 'Raw runs not in the repository: the saved runs the replay reads (sources\' passages). The replay script is committed with the research package\'s experiments; the figures are read from the committed code.json, its output at the commit named.' },
  { ids: ['tuning-e3-e12', 'tuning-e14', 'tuning-e15bc', 'tuning-e10', 'tuning-e16', 'tuning-e18', 'tuning-e19', 'tuning-variance'],
    note: 'Raw runs not in the repository: the research package\'s run folders (sources\' passages). The figures are read from the committed evals/runs/tuning-recount/rows.json, which src/retrieval/tuning-recount.ts made from them.' },
];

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
    limit: `${nStudies} studies only, so the intervals of named-study search and the extra-searches control overlap; one run of every setting but named-study search; `
      + 'our settings are counted on the sources the pipeline kept, the plain search on its raw results; our questions and our scorer. '
      + 'No held-out plan searches preprints (every saved plan read), so the later preprints search for named studies leaves these results unchanged. '
      + 'One finding from these held-out search logs was passed on to retrieval development: on the CRISPR question the named-study search had sent each paper\'s name with "trial" appended. '
      + 'It was decided then that these figures stand and that the named-search wording does not change before hand-in; the wording code is the same at the measured version and the shipped one (the planner\'s own query, or the name plus "trial"), and the only search added since, the preprints search, runs on no held-out plan.' },
  [13, nStudies, arm('baseline').found, arm('off').found, arm('control').found, arm('loop').found, ...onFound, onRepeats.length].map(String)
    .concat(...['baseline', 'off', 'control', 'on', 'loop'].map((a) => [...usd(arm(a).meanCostUsd), `${Math.round(arm(a).meanSecs)} s`, String(Math.round(arm(a).meanSecs))])));

  // One run of the deployed service (its own task list only), as the reviewer's key sees each task.
  type Dep = { summary: { fromTaskList?: boolean; tasks: number; outcomes: Record<string, number>; found: number; expected: number; tasksWithAFailedCheck: number; costUsd: { total: number; max: number }; wallSecs: { median: number } } };
  const dep = json<Dep>('runs/deployed-run-1/scores.json').summary;
  if (!dep.fromTaskList) throw new Error('deployed-run: scores.json must come from one run (score-deployed --tasks)');
  const notDone = Object.entries(dep.outcomes).filter(([o]) => o !== 'complete' && o !== 'complete_partial');
  const PLAIN_OUTCOME: Record<string, string> = { no_sources: 'it found no usable sources' };
  for (const [o] of notDone) if (!PLAIN_OUTCOME[o]) throw new Error(`deployed-run: no plain words for the outcome ${o}`);
  const notDoneQs = json<{ rows: { question: string; outcome: string }[] }>('runs/deployed-run-1/scores.json').rows
    .filter((r) => r.outcome !== 'complete' && r.outcome !== 'complete_partial').map((r) => r.question);
  if (notDone.length && JSON.stringify(notDoneQs) !== '["q34"]') throw new Error(`deployed-run: the limit names q34 as the one unfinished task, but it was ${notDoneQs.join(', ')}`);
  add({ id: 'deployed-run',
    statement: `One run of ${dep.tasks} tasks on the deployed service: ${dep.outcomes.complete ?? 0} completed and kept ${dep.found} of ${dep.expected} expected studies; ${dep.tasksWithAFailedCheck} failed a code check; $${dep.costUsd.total.toFixed(2)} in all, at most $${dep.costUsd.max.toFixed(2)} a task, median ${Math.round(dep.wallSecs.median)} s`,
    value: `${dep.found}/${dep.expected}; $${dep.costUsd.total.toFixed(2)}`, run: 'evals/runs/deployed-run-1 (scores.json, from the task views read by GET /tasks/<id>)',
    countedOn: `${dep.tasks} development questions (tuning set), one task each`, countedBy: 'code',
    limit: `Development questions the pipeline was tuned on, so not a held-out figure; one run each.${notDone.length ? ` The task that did not complete (${notDone.map(([o]) => PLAIN_OUTCOME[o]).join('; ')}) is the invented-drug question, which now ends as a completed "nothing found" result.` : ''}` },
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
    value: `$${c.mean.toFixed(3)} mean; ${st.paidCallsRetried}/${st.paidCalls} retried`, run: `evals/runs/deployed-run-1 (scores.json, from the task views and the ledger steps exported from the deployed service)`,
    countedOn: `${st.tasks} tasks, one run`, countedBy: 'code',
    limit: 'Development questions, one run, 4 tasks at a time; compute is our estimate from active seconds at the Cloud Run price, not a bill.' },
  [st.tasks, st.paidCalls, st.paidCallsRetried, Math.round(st.searchesMean), Math.round(st.modelCallsMean), st.modelCallsMean.toFixed(1), st.modelCallsMean.toFixed(2)].map(String)
    .concat(usd(c.mean), usd(c.min), usd(c.max), [`$${work.computeUsd.mean.toFixed(4)}`]));

  // Task 3's scaling table: the stated assumptions, the same run's per-task timings and token counts, and the limits
  // where they are set, through src/scaling.ts. Every cell, and where each limit is reached, is printed from here.
  const scIn = json<ScalingInputs>('runs/deployed-run-1/scaling-inputs.json');
  const scl = scaling(scIn), sMeas = scl.measured, sBrk = scl.breaks, sRow = scl.rows;
  const f1 = (v: number) => v.toFixed(1), f0 = (v: number) => v.toFixed(0);
  if (!sMeas.outputBinds) throw new Error('scaling-arithmetic: the input limit now binds first; reword the statement');
  add({ id: 'scaling-arithmetic',
    statement: `Assuming 1x = ${ASSUMED.tasksADay} tasks a day with a fifth in the busiest hour, and per task as measured on the deployed run `
      + `(median ${f1(sMeas.slotSecs)} s from start to finish, ${f1(sMeas.heldSecs)} s from POST; ${f0(sMeas.searches)} searches; ${f1(sMeas.callsPerTask)} Vercel function calls (the POST, polls at the server's pace and two page renders); `
      + `${Math.round(sMeas.inPerRunningMin).toLocaleString('en-US')} input and ${Math.round(sMeas.outPerRunningMin).toLocaleString('en-US')} output tokens a minute for each running task, so 4 at once use about ${Number((sMeas.tokenShareAtFour * 100).toPrecision(1))}% of the output limit), `
      + `the busiest hour at 1x/10x/100x has tasks running at once ${sRow.running.join(' / ')}, admitted at once ${sRow.admitted.join(' / ')}, `
      + `Vercel function calls a month ${sRow.vercel.join(' / ')}, model token use ${sRow.tokens.join(' / ')} of the limit, Valyu searches a day ${sRow.searchesADay.join(' / ')}, `
      + `daily-budget writes a second ${sRow.budgetWrites.join(' / ')}. Limits are reached near: the queue's ${scIn.limits.queueAtOnce} at ${f1(sBrk.queueAt)}x; Hobby's calls at ${f1(sBrk.vercelAt)}x (${f1(sBrk.vercelAtIfGateCounts)}x if the access-code check counts as a call); `
      + `admission's ${sBrk.admittedLimit} at ${f1(sBrk.admissionAt)}x; the model's token limit at ${f0(sBrk.tokenLimitAtOnce)} tasks at once, ${f0(sBrk.tokenLimitAt)}x`,
    value: `running ${sRow.running.join('/')}; tokens ${sRow.tokens.join('/')}`,
    run: 'evals/runs/deployed-run-1/scaling-inputs.json (built by src/run/scaling-inputs.ts from the run\'s views and ledger steps; limits read from infra/setup.sh, the api\'s store defaults and pollAfterMs, and packages/providers/measurements/anthropic-rate-limits.json)',
    countedOn: `${sMeas.tasks} tasks, one run, at most 4 at once; the 10x and 100x columns are multiples of 1x`, countedBy: 'code',
    limit: 'Arithmetic on one run of development questions: real load is burstier than an hourly mean, so limits are reached sooner at peaks. Function calls assume one viewer, polling at the server\'s pace in a visible tab, and count the access-code check that runs before every page and API request as no call of its own: Vercel\'s documentation does not say whether it counts against the function-call allowance, and we did not measure it. If it does, every call counts twice (the second figure); if it is billed as compute instead, Hobby\'s Active CPU allowance is a further limit we did not measure. Token use is the mean per running task, not the peak minute; the output limit (thinking included) is reached first.' },
  // a cell may be printed without its unit or its "~"; the limits are printed as "2M input, 400k output"
  [...sRow.running, ...sRow.admitted, ...sRow.vercel, ...sRow.vercel.map((v) => v.replace(/M$/, '')), ...sRow.tokens, ...sRow.tokens.map((v) => v.replace(/^~/, '')),
    String(scIn.limits.outputTokensAMinute / 1000), ...sRow.searchesADay, ...sRow.budgetWrites,
    f1(sBrk.queueAt), f0(sBrk.queueAt), f1(sBrk.vercelAt), f0(sBrk.vercelAt), f1(sBrk.vercelAtIfGateCounts), f0(sBrk.vercelAtIfGateCounts), String(sBrk.admittedLimit), f1(sBrk.admissionAt), f0(sBrk.admissionAt),
    f0(sBrk.tokenLimitAtOnce), f0(sBrk.tokenLimitAt), String(Math.round(sBrk.tokenLimitAt / 10) * 10), `${Number((sMeas.tokenShareAtFour * 100).toPrecision(1))}%`,
    f1(sMeas.slotSecs), f0(sMeas.slotSecs), f1(sMeas.heldSecs), f0(sMeas.heldSecs), f0(sMeas.searches), f1(sMeas.callsPerTask), f0(sMeas.callsPerTask),
    String(ASSUMED.tasksADay), String(scIn.limits.queueAtOnce)]);

  // The same run's ledger against the providers' receipts (apps/api/scripts/reconcile-costs.mjs on the run's 20 tasks).
  const rec = readFileSync(root('runs/deployed-run-1/reconcile.txt'), 'utf8');
  const ri = json<{ commit: string; valyuUsd: number; modelUsd: number; created: number }>('runs/deployed-run-1/run-info.json');
  const num = (re: RegExp) => Number(re.exec(rec)?.[1]);
  const recV = num(/Valyu \$([\d.]+)/), recA = num(/Anthropic \$([\d.]+)/), recTasks = num(/^tasks (\d+)/m), recPaid = num(/with receipts (\d+)/), recTx = num(/tx ids (\d+)/);
  if (!/no problems/.test(rec) || recTasks !== ri.created) throw new Error('deployed-run-receipts: the reconcile found problems or covered another task list');
  const toCent = (x: number) => Math.round(x * 100);
  if (toCent(recV) !== toCent(ri.valyuUsd) || toCent(recA) !== toCent(ri.modelUsd)) throw new Error('deployed-run-receipts: receipts and ledger totals differ by a cent or more');
  add({ id: 'deployed-run-receipts',
    statement: `On the same run, all ${recPaid} paid calls have a receipt, each finished step's cost equals its receipt, none of the ${recPaid} cost more than it reserved (the closest reserved exactly its charge), and no Valyu transaction id repeats. Valyu's $${recV.toFixed(2)} is the sum of Valyu's own per-call charges (${recTx} transaction ids). The model's $${recA.toFixed(2)} is the token usage Anthropic reported for each call, priced at the list price by our code, the same arithmetic the ledger uses, so the model's dollars agree by construction and are not an independent check`,
    value: `$${recV.toFixed(2)} + $${recA.toFixed(2)}; ${recPaid} receipts`, run: 'evals/runs/deployed-run-1/reconcile.txt (apps/api/scripts/reconcile-costs.mjs), run-info.json',
    countedOn: `${recTasks} tasks, one run on ${ri.commit}; every paid call finished with its reservation recorded`, countedBy: 'code',
    limit: 'This checks our own bookkeeping against what each provider returned per call, not against a bill: neither total was compared with an invoice or the providers\' dashboards. Only Valyu reports a charge per call; for the model, our price table is the only source of the dollar figure.' },
  [recTasks, recPaid, recTx].map(String).concat(usd(recV), usd(recA)));

  // The api's idle cost and cold starts, from the dated record infra/measure-cloud-run.mjs writes (catalogue prices, the
  // deployed size, and each instance start's log times). Recomputed here from the parts, not copied from its totals.
  type CloudRun = { readAt: string; prices: Record<'idleCpu' | 'idleMemory', { usd: number; unit: string }>; deployed: { cpu: number; memoryGiB: number; minInstances: number; revision: string };
    coldStarts: { since: string; starts: { reason: string; startedAt: string; listeningAt: string }[] } };
  const cr = JSON.parse(readFileSync(root('../infra/measurements/cloud-run.json'), 'utf8')) as CloudRun;
  const warmPerDay = (cr.deployed.cpu * cr.prices.idleCpu.usd + cr.deployed.memoryGiB * cr.prices.idleMemory.usd) * 86_400;
  const visitorStarts = cr.coldStarts.starts.filter((x) => x.reason === 'AUTOSCALING').map((x) => (Date.parse(x.listeningAt) - Date.parse(x.startedAt)) / 1000).sort((x, y) => x - y);
  const midStart = visitorStarts.length % 2 ? visitorStarts[visitorStarts.length >> 1]! : (visitorStarts[visitorStarts.length / 2 - 1]! + visitorStarts[visitorStarts.length / 2]!) / 2;
  add({ id: 'api-idle-cost',
    statement: `The api keeps no warm instance (minimum instances ${cr.deployed.minInstances}); one would cost $${warmPerDay.toFixed(2)} a day at list price (${cr.deployed.cpu} vCPU and ${cr.deployed.memoryGiB} GiB at the idle-instance prices). `
      + `Instead the first request after an idle spell waits for a cold start: median ${midStart.toFixed(1)} s from instance start to the api listening, over ${visitorStarts.length} starts made by traffic (${visitorStarts[0]!.toFixed(1)} to ${visitorStarts.at(-1)!.toFixed(1)} s)`,
    value: `$${warmPerDay.toFixed(2)} a day; ${midStart.toFixed(1)} s`, run: `infra/measurements/cloud-run.json (infra/measure-cloud-run.mjs, read ${cr.readAt.slice(0, 10)}; prices from Google's Cloud Billing catalogue)`,
    countedOn: `revision ${cr.deployed.revision}'s size; instance starts since ${cr.coldStarts.since.slice(0, 10)} whose reason is autoscaling (starts during a deploy left out)`, countedBy: 'code',
    limit: 'List price before any free tier. The cold start is measured from the log line of the instance starting to the api listening; the first request is then still served on top, so a visitor waits somewhat longer.' },
  [...usd(warmPerDay), midStart.toFixed(1), String(visitorStarts.length), visitorStarts[0]!.toFixed(1), visitorStarts.at(-1)!.toFixed(1), String(cr.deployed.memoryGiB)]);

  // The writer's input bound: characters per token assumed, against Haiku's measured ratio on saved evidence.
  const ct = JSON.parse(readFileSync(root('../packages/providers/measurements/haiku-chars-per-token.json'), 'utf8')) as { samples: { charsPerToken: number }[] };
  const assumed = Number(/HAIKU_CHARS_PER_TOKEN = ([\d.]+)/.exec(readFileSync(root('../packages/providers/src/anthropic-client.ts'), 'utf8'))?.[1]);
  const ratios = ct.samples.map((x) => x.charsPerToken);
  add({ id: 'chars-per-token',
    statement: `The input bound counts ${assumed} characters a token; on ${ratios.length} saved evidence samples Haiku used ${Math.min(...ratios)} to ${Math.max(...ratios)} characters a token`,
    value: `${assumed} < ${Math.min(...ratios)}`, run: 'packages/providers/measurements/haiku-chars-per-token.json (packages/providers/scripts/count-tokens.mjs, the free token-count endpoint)',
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
    countedOn: 'one held-out question each, first run of each setting, chosen by the rule in RULE.md (committed before looking)', countedBy: 'code',
    limit: 'Two questions, one run each: they show the mechanism and its limit, not a rate. In the example the extra-searches control found the study too.' },
  [...exFigs(ex.example), ...exFigs(ex.counter)]);

  // The final held-out score: the shipped writer on the held-out run's saved evidence (no new searches), read blind.
  type HoQ = { id: string; foundNotCited: string[] };
  const hw = json<{ reports: number; completed: number; supported: { k: number; n: number; range: [number, number] }; partly: number; notSupported: number; unanswered: number;
    studies: { found: number; citedOfFound: number }; keyStudyCells: { total: Record<'own' | 'trial_linked' | 'secondary' | 'nothing', number>; trials: Record<'own' | 'trial_linked' | 'secondary' | 'nothing', number>; ownInEvidenceNotCited: number };
    meanCostUsd: number; meanSecs: number; perQuestion: HoQ[] }>('runs/heldout-final/tally.json');
  const hoi = instrumentOf('heldout-final');
  const r100 = (x: number) => String(Math.round(x * 100));
  add({ id: 'heldout-writer',
    statement: `On the ${hw.reports} held-out questions, blind readers under the ${hoi} instrument marked ${hw.supported.k} of ${hw.supported.n} cited sentences in the shipped writer's reports supported (${Math.round((hw.supported.k / hw.supported.n) * 100)}%, ${r100(hw.supported.range[0])} to ${r100(hw.supported.range[1])}), ${hw.partly} partly supported and ${hw.notSupported} not supported; ${hw.completed} of ${hw.reports} reports completed, at $${hw.meanCostUsd.toFixed(3)} and ${Math.round(hw.meanSecs)} s of writing a report`,
    value: `${hw.supported.k}/${hw.supported.n}`, run: 'evals/runs/heldout-final (tally.json, plan.json; labels in heldout-final-readers)',
    countedOn: `every cited sentence of one report per held-out question, written by the shipped writer from the held-out run's saved evidence (named-study search on), instrument ${hoi}`, countedBy: 'blind readers',
    limit: `${hw.unanswered} sentences went unanswered (the reader declined them). One report per question; the readers are one model family. The tuning full set under the same instrument was 89%, on different questions.` },
  [...rateFigures({ k: hw.supported.k, n: hw.supported.n }), r100(hw.supported.range[0]), r100(hw.supported.range[1]), String(hw.partly), String(hw.notSupported), String(hw.completed), String(hw.reports),
    ...usd(hw.meanCostUsd), String(Math.round(hw.meanSecs)), String(hw.unanswered), hoi, '89%']);

  const missed = hw.perQuestion.flatMap((q) => q.foundNotCited.map((s) => `${s} (${q.id})`));
  // How the held-out labels were settled: a second reader on a seeded 30%, a third on their splits.
  type Reader = { model: string; asked: number; answered: number };
  const hr = json<{ readers: Record<'a' | 'b' | 'c', Reader>; n: number; agree: number; agreement: { rate: number; range: [number, number] }; kappa: { value: number }; splits: number; unanswered: number }>('runs/heldout-final-readers/agreement.json');
  const hplan = json<{ pairs: number; second: number }>('runs/heldout-final/plan.json');
  if (hr.readers.a.asked !== hplan.pairs || hr.readers.b.asked !== hplan.second || hr.readers.a.answered !== hw.supported.n) throw new Error('heldout-readers: the reader counts do not match the plan and the tally');
  const share = Math.round((100 * hplan.second) / hplan.pairs);
  const rng = hr.agreement.range.map((x) => Math.round(x * 100));
  add({ id: 'heldout-readers',
    statement: `On the held-out reports a second blind reader read a seeded ${share}% of the cited sentences (${hplan.second}); where both answered, the two agreed on ${hr.agree} of ${hr.n} (${Math.round(hr.agreement.rate * 100)}%, ${rng[0]} to ${rng[1]}; kappa ${hr.kappa.value.toFixed(2)}), and a third reader settled the ${hr.splits} splits. Every other sentence keeps the first reader's label`,
    value: `${hr.agree}/${hr.n} agreed; ${hr.splits} settled by a third`,
    run: 'evals/runs/heldout-final-readers (agreement.json, labels.jsonl) and evals/runs/heldout-final (plan.json)',
    countedOn: `the ${hplan.pairs} cited sentences of the 13 held-out reports; the second reader on ${hplan.second} of them`,
    countedBy: 'blind readers',
    limit: `All three readers are the same model (${hr.readers.a.model}), so agreement between them shows consistency, not independent judgement. ${hplan.pairs - hplan.second} sentences had one reader only. The third reader was also asked the ${hr.unanswered} the second left unanswered.` },
  [String(share) + '%', String(hplan.second), String(hr.agree), String(hr.n), `${Math.round(hr.agreement.rate * 100)}%`, String(rng[0]), String(rng[1]), hr.kappa.value.toFixed(2), String(hr.splits), String(hplan.pairs), String(hplan.pairs - hplan.second), String(hr.unanswered)]);

  add({ id: 'heldout-studies-cited',
    statement: `Of the ${hw.studies.found} expected studies among the held-out reports' sources, the reports cite ${hw.studies.citedOfFound}${missed.length ? `; not cited: ${missed.join(', ')}` : ''}`,
    value: `${hw.studies.citedOfFound}/${hw.studies.found}`, run: 'evals/runs/heldout-final (tally.json)',
    countedOn: `the ${hw.reports} held-out reports above: an expected study counts as cited when a source a sentence cites is that study (the retrieval score's identity rule)`, countedBy: 'code',
    limit: 'Cited means at least one sentence of the report cites a passage of a source that is the study: the same NCT id, DOI, PMID, arXiv id or patent number in the source\'s own fields, never a mention in its text. It says the report used the study, not that it described it correctly; the readers cover that sentence by sentence.' },
  [String(hw.studies.found), String(hw.studies.citedOfFound), ...missed]);

  const kc = hw.keyStudyCells.total, kcN = kc.own + kc.trial_linked + kc.secondary + kc.nothing;
  const hf = json<{ total: { flags: number; sentencesFlagged: number; foundIn: number; name: number; neither: number } }>('runs/heldout-final/number-flags.json').total;
  const kr = json<{ rows: [string, string, string, string][] }>('runs/heldout-final/key-rows-check.json').rows;
  const krN = (v: string) => kr.filter((r) => r[2] === v).length;
  const misread = krN('own_misread'), secGap = krN('secondary_gap');
  const secOffered = krN('secondary_result_offered'), secCut = krN('secondary_result_cut'), secNoResult = krN('secondary_result_not_held');
  const secHeld = secOffered + secCut + secNoResult;
  const ownAll = kc.own + kc.trial_linked + misread;
  add({ id: 'heldout-report-checks',
    statement: `In the held-out reports' ${kcN} key-studies rows, the "Primary result" cell cites the study's own paper or record, or a paper linked to its trial, in ${ownAll}, and a review, editorial or news item in ${secHeld + secGap}: in ${secOffered} a passage of the study's own paper that reached the writer stated the finding, in ${secCut} the study's own paper was held but its result passage was cut by the writer's input limit, in ${secNoResult} its own sources held no result (methods only, or a registry record without results), and in ${secGap} the evidence held no report of the study's own; the number check flagged ${hf.flags} numbers in ${hf.sentencesFlagged} sentences: ${hf.foundIn} stand in another cited passage, ${hf.name} are part of a trial's name, ${hf.neither} neither`,
    value: `rows ${ownAll} own / ${secHeld + secGap} secondary of ${kcN}; flags ${hf.flags}`, run: 'evals/runs/heldout-final (tally.json, key-rows-check.json, number-flags.json)',
    countedOn: `the ${hw.reports} held-out reports above. Rows: a code rule (${kc.own} own, ${kc.trial_linked} trial-linked, ${kc.secondary} secondary, ${kc.nothing} nothing), then every one of its ${kc.secondary} secondary rows read by hand: ${misread} cite the study's own paper under a descriptive row name or a title without the acronym. Flags: the current checker rerun on the saved reports with no model call (it gives the stored flags on all 15 reports checked that were written after its last change)`, countedBy: 'code, hand-checked',
    limit: `One reader, by hand; which passages reached the writer was read from its prompt, rebuilt from the saved run with no model call. ${kcN - 6} of the rows are on clinical questions; the 6 on the question outside medicine all cite their own paper. A flag is a prompt for a reader, not a proven error.` },
  [String(kcN), String(ownAll), String(secHeld + secGap), String(secOffered), String(secCut), String(secNoResult), String(secGap), String(kc.own), String(kc.trial_linked), String(kc.secondary), String(kc.nothing), String(misread), String(kcN - 6), String(hf.flags), String(hf.sentencesFlagged), String(hf.foundIn), String(hf.name), String(hf.neither)]);

  // The held-out reports rewritten after the table change, on the same saved evidence. The held-out set suggested the
  // change, so this is a check after it, not a held-out result; the writer was not changed again on what it showed.
  type AfterCode = { reports: number; completed: number; fallbackEffortLow: number; fallbackFirstAnswer: number; studies: { found: number; citedOfFound: number };
    keyStudyCells: { total: { own: number; trial_linked: number; secondary: number; nothing: number } }; numberFlags: { flags: number }; meanCostUsd: number; meanSecs: number };
  const af = json<AfterCode>('runs/heldout-after-fix/code.json');
  const ar = json<{ rows: [string, string, string, string][] }>('runs/heldout-after-fix/key-rows-check.json').rows;
  const arN = (v: string) => ar.filter((r) => r[2] === v).length;
  const aRows = af.keyStudyCells.total.own + af.keyStudyCells.total.trial_linked + af.keyStudyCells.total.secondary + af.keyStudyCells.total.nothing;
  const aOffered = arN('secondary_result_offered'), aCut = arN('secondary_result_cut'), aNoResult = arN('secondary_result_not_held'), aGap = arN('secondary_gap');
  const aSec = aOffered + aCut + aNoResult + aGap;
  type CellCount = { supported: number; partly: number; not: number; unanswered: number };
  const cAfter = json<{ final: { all: CellCount } }>('runs/heldout-after-fix/cells/tally.json').final.all, cBefore = json<CellCount>('runs/heldout-final/cells.json');
  const answered = (c: CellCount) => c.supported + c.partly + c.not;
  const cellRange = (c: CellCount) => wilson(c.supported, answered(c)).map((x) => Math.round(x * 100));
  const [bLo, bHi] = cellRange(cBefore), [aLo, aHi] = cellRange(cAfter);
  add({ id: 'heldout-after-table-fix',
    statement: `With the writer after the table change and before the W8 trim order (not the shipped version), the ${af.reports} held-out reports rewritten on the same evidence: ${af.completed} completed; ${af.studies.citedOfFound} of ${af.studies.found} expected studies cited; ${aRows} key-studies rows (${kcN} before); `
      + `a review, editorial or news item gives the result in ${aSec} rows (${secHeld + secGap} before): in ${aOffered} (${secOffered} before) a passage of the study's own paper that reached the writer stated the finding, in ${aCut} (${secCut} before) the own paper's result passage was cut by the writer's input limit, in ${aNoResult} (${secNoResult} before) the own sources held no result, in ${aGap} (${secGap} before) the evidence held no report of the study's own; `
      + `blind readers marked ${cAfter.supported} of ${answered(cAfter)} table cells supported (${Math.round((cAfter.supported / answered(cAfter)) * 100)}%, ${aLo}-${aHi}%), against ${cBefore.supported} of ${answered(cBefore)} before (${Math.round((cBefore.supported / answered(cBefore)) * 100)}%, ${bLo}-${bHi}%); the number check flagged ${af.numberFlags.flags} numbers (${hf.flags} before)`,
    value: `secondary rows ${aSec} of ${aRows} (before ${secHeld + secGap} of ${kcN}); writer slips ${aOffered} (before ${secOffered}); cells ${cAfter.supported}/${answered(cAfter)} (before ${cBefore.supported}/${answered(cBefore)})`,
    run: 'evals/runs/heldout-after-fix (code.json, key-rows-check.json, cells/tally.json; labels in heldout-after-fix-readers) against evals/runs/heldout-final (key-rows-check.json, cells.json)',
    countedOn: `the ${af.reports} held-out questions' saved evidence, writer rewritten with no new search; cells read by the same readers' model and instrument as before (${cAfter.unanswered} unanswered after, ${cBefore.unanswered} before); rows by the code rule, then every rule-secondary row by hand`,
    countedBy: 'code, hand-checked',
    limit: 'The held-out set suggested this change, so this is a check after it, not a held-out result, and the writer was not changed again on it. The change was meant to stop a result cell citing a review while the study\'s own paper was held. Read against the writer\'s prompt, only one such row before it was a writer slip, and that row is gone; in every other row, before and after, no passage of the study\'s own that reached the writer stated the result, so no writer instruction could change them: that weakness is upstream, in which passages of a held paper reach the writer. Hand read by one reader.' },
  [String(af.reports), String(af.completed), String(af.studies.citedOfFound), String(af.studies.found), String(aRows), String(aSec), String(aOffered), String(aCut), String(aNoResult), String(aGap),
    String(secHeld + secGap), String(secOffered), String(secCut), String(secNoResult),
    String(cAfter.supported), String(answered(cAfter)), String(cBefore.supported), String(answered(cBefore)), `${Math.round((cAfter.supported / answered(cAfter)) * 100)}%`, `${Math.round((cBefore.supported / answered(cBefore)) * 100)}%`,
    `${aLo}-${aHi}%`, `${bLo}-${bHi}%`, String(cAfter.unanswered), String(cBefore.unanswered), String(af.numberFlags.flags)]);

  // The same check on the W8 writer (a found named study's sources come first when the input is cut), before the own-report rule.
  const sf = json<AfterCode>('runs/heldout-shipped/code.json');
  const sr = json<{ rows: [string, string, string, string][] }>('runs/heldout-shipped/key-rows-check.json').rows;
  const srN = (v: string) => sr.filter((r) => r[2] === v).length;
  const sRows = sf.keyStudyCells.total.own + sf.keyStudyCells.total.trial_linked + sf.keyStudyCells.total.secondary + sf.keyStudyCells.total.nothing;
  const sOffered = srN('secondary_result_offered'), sCut = srN('secondary_result_cut'), sNoResult = srN('secondary_result_not_held'), sGap = srN('secondary_gap');
  const sSec = sOffered + sCut + sNoResult + sGap;
  add({ id: 'heldout-shipped',
    statement: `With the W8 writer at d1ae8f8, before the own-report rule (not the version that ships), the ${sf.reports} held-out reports rewritten on the same evidence: ${sf.completed} completed, ${sf.fallbackEffortLow + sf.fallbackFirstAnswer} of them by a writer fallback; ${sf.studies.citedOfFound} of ${sf.studies.found} expected studies cited; ${sRows} key-studies rows; `
      + `a review, editorial or news item gives the result in ${sSec} rows (${aSec} before W8): in ${sOffered} a passage of the study's own paper that reached the writer stated the finding, in ${sCut} (${aCut} before W8) the own paper's result passage was cut by the writer's input limit, in ${sNoResult} (${aNoResult} before W8) the own sources that reached the writer held no result, in ${sGap} (${aGap} before W8) the evidence held no report of the study's own; the number check flagged ${sf.numberFlags.flags} numbers (${af.numberFlags.flags} before W8)`,
    value: `secondary rows ${sSec} of ${sRows}; cut ${sCut} (before W8 ${aCut}); expected cited ${sf.studies.citedOfFound}/${sf.studies.found}`,
    run: 'evals/runs/heldout-shipped (code.json, key-rows-check.json) against evals/runs/heldout-after-fix', countedOn: `the ${sf.reports} held-out questions' saved evidence, the writer of main d1ae8f8 with no new search; rows by the code rule, then every rule-secondary row by hand against the writer's rebuilt prompt; no reader round`,
    countedBy: 'code, hand-checked',
    limit: 'The held-out set suggested these changes, so this is a check after fixes, not a held-out result; W8\'s mechanism was found on a live example after a suspicion from the earlier check. Of the 3 rows whose result passage was cut, 2 now cite their own paper\'s result; the third is still cut because the named-study search matched a review naming the trial, not the trial\'s own page. Of the rows whose own text held no result, one is a journal page whose passages that reached the writer were an author list, a supplement list and figure captions. The number-flag counts are given as counts, not a comparison: the same writer flagged 1 and 13 in two identical runs (writer-flag-variance). Hand read by one reader.' },
  [sf.reports, sf.completed, sf.fallbackEffortLow + sf.fallbackFirstAnswer, sf.numberFlags.flags, af.numberFlags.flags, sf.studies.citedOfFound, sf.studies.found, sRows, sSec, sOffered, sCut, sNoResult, sGap, aSec, aCut, aNoResult, aGap].map(String));

  // The same check on the writer that ships: the own-report rule (a study is found only by its own report) and W10's input order.
  type NamedCode = { namedLabels: { found_cited: number; found_not_cited: number; not_found_related: number; not_found: number; not_searched: number };
    namedFoundCheck: { expected: number; ownById: number; otherWorkById: number; noIdOnly: number; notExpected: number } };
  const wf = json<AfterCode & NamedCode>('runs/heldout-w10/code.json');
  const sfn = json<NamedCode>('runs/heldout-shipped/code.json');
  const wr = json<{ rows: [string, string, string, string][] }>('runs/heldout-w10/key-rows-check.json').rows;
  const wrN = (v: string) => wr.filter((r) => r[2] === v).length;
  const wRows = wf.keyStudyCells.total.own + wf.keyStudyCells.total.trial_linked + wf.keyStudyCells.total.secondary + wf.keyStudyCells.total.nothing;
  const wOffered = wrN('secondary_result_offered'), wCut = wrN('secondary_result_cut'), wNoResult = wrN('secondary_result_not_held'), wGap = wrN('secondary_gap');
  const wSec = wOffered + wCut + wNoResult + wGap;
  const wl = wf.namedLabels, wc = wf.namedFoundCheck, sc = sfn.namedFoundCheck;
  const wFound = wl.found_cited + wl.found_not_cited;
  add({ id: 'heldout-w10',
    statement: `With the writer that ships (main e13539a: a named study counts as found only by its own report, and W10's input order), the ${wf.reports} held-out reports rewritten on the same evidence: ${wf.completed} completed, ${wf.fallbackEffortLow + wf.fallbackFirstAnswer} of them by a writer fallback; ${wf.studies.citedOfFound} of ${wf.studies.found} expected studies cited; ${wRows} key-studies rows; `
      + `a review, editorial or news item gives the result in ${wSec} rows (${sSec} with the W8 writer): in ${wOffered} a passage of the study's own that reached the writer stated the finding, in ${wCut} the own paper's result passage was cut by the writer's input limit, in ${wNoResult} the own sources that reached the writer held no result, in ${wGap} the evidence held no report of the study's own; `
      + `named studies: ${wl.found_cited} found and cited, ${wl.found_not_cited} found and not cited, ${wl.not_found_related} with the main report not found but related sources held, ${wl.not_found} not found; `
      + `of the ${wc.expected} "found" labels on expected studies, ${wc.ownById} rest on a source carrying that study's ID and ${wc.otherWorkById} only on another work (${sc.otherWorkById} of ${sc.expected} with the W8 writer); the number check flagged ${wf.numberFlags.flags} numbers (${sf.numberFlags.flags} with the W8 writer)`,
    value: `secondary rows ${wSec} of ${wRows}; found labels resting only on another work ${wc.otherWorkById} of ${wc.expected} (W8 writer ${sc.otherWorkById} of ${sc.expected}); expected cited ${wf.studies.citedOfFound}/${wf.studies.found}`,
    run: 'evals/runs/heldout-w10 (code.json, key-rows-check.json) against evals/runs/heldout-shipped', countedOn: `the ${wf.reports} held-out questions' saved evidence, rewritten from a clean worktree at e13539a32219 with no new search; rows by the code rule, then every rule-secondary row by hand against the writer's prompt rebuilt at the same commit; found labels checked by IDs only (src/retrieval/identity.ts); no reader round`,
    countedBy: 'code, hand-checked',
    limit: `The held-out set suggested these changes, so this is a check after fixes, not a held-out result. One own paper that is held is labelled not found: CLEAR SYNERGY's journal page, whose title does not carry the trial's name; its result passage is cut, as with the W8 writer. The ID check covers the expected studies only (${wc.expected} of ${wFound} found labels). A found label's own sources can also include papers its registry record links to and sibling registrations (LOVIT's ARDS and COVID-19 records). The number-flag counts are counts, not a comparison (writer-flag-variance). Hand read by one reader.` },
  [wf.reports, wf.completed, wf.fallbackEffortLow + wf.fallbackFirstAnswer, wf.studies.citedOfFound, wf.studies.found, wRows, wSec, sSec, wOffered, wCut, wNoResult, wGap, wl.found_cited, wl.found_not_cited, wl.not_found_related, wl.not_found, wc.expected, wc.ownById, wc.otherWorkById, sc.otherWorkById, sc.expected, wf.numberFlags.flags, sf.numberFlags.flags, wFound].map(String));

  // Model choice: the writer at default effort, at effort high (64k output limit), and on Sonnet 5.5, same evidence.
  type E11Cell = { n: number; supported: number; partly: number; not: number; statedMoreWidely: number };
  type E11Code = { reports: number; completed: number; reAsked: number; cutOffs: number; firstCutOffs: number; meanCostUsd: number; meanSecs: number };
  const e11 = json<Record<'A' | 'B' | 'C', { all: E11Cell }>>('runs/e11/tally.json');
  const e11c = json<Record<'A' | 'B' | 'C' | 'B32k', E11Code>>('runs/e11/code.json');
  const armName = { A: 'Haiku 5.5 at its default effort (shipped)', B: 'Haiku 5.5 at effort high', C: 'Sonnet 5.5' } as const;
  const e11Arm = (a: 'A' | 'B' | 'C') => `${armName[a]} ${e11[a].all.supported} of ${e11[a].all.n} (${Math.round((e11[a].all.supported / e11[a].all.n) * 100)}%), $${e11c[a].meanCostUsd.toFixed(3)} and ${Math.round(e11c[a].meanSecs)} s a report`;
  add({ id: 'writer-model-choice',
    statement: `On the headline, answer and "where the studies differ" sentences of three tuning questions, blind readers marked supported: ${(['A', 'B', 'C'] as const).map(e11Arm).join('; ')}. At the shipped output limit, effort high was cut off on ${e11c.B32k.firstCutOffs} first answers of ${e11c.B32k.reports} (each report then completed at effort low) and on ${e11c.B32k.cutOffs - e11c.B32k.firstCutOffs} re-ask, whose report failed`,
    value: `${(['A', 'B', 'C'] as const).map((a) => `${e11[a].all.supported}/${e11[a].all.n}`).join(' / ')}`, run: 'evals/runs/e11 (tally.json, code.json, plan.json; labels in e11-readers)',
    countedOn: 'Q2, Q5 and Q9 of the tuning set for the readers (sources instrument; reports from the same saved evidence); cost and time counted by code over every question each setting wrote (10, 10 and 5)', countedBy: 'blind readers',
    limit: 'Three questions and part of each report: the ranges overlap and this shows no sign either way, not a ranking. Effort high was measured with a doubled output limit, so it is not the shipped setup.' },
  [...(['A', 'B', 'C'] as const).flatMap((a) => [...rateFigures({ k: e11[a].all.supported, n: e11[a].all.n }), ...usd(e11c[a].meanCostUsd), String(Math.round(e11c[a].meanSecs))]),
    String(e11c.B32k.firstCutOffs), String(e11c.B32k.reports), String(e11c.B32k.cutOffs - e11c.B32k.firstCutOffs),
    // "costs about N times as much": effort high's mean cost over the shipped arm's, from the unrounded means
    (e11c.B.meanCostUsd / e11c.A.meanCostUsd).toFixed(1)]);

  // The writer's W7 change (which studies earn a key-studies row; plain labels outside drug trials), tuning questions.
  type W7Arm = { reports: number; namedFound: number; namedCited: number; flags: number; reAsked: number; emptyCellsNonTrial: number };
  const w7 = json<Record<'A' | 'B2', W7Arm>>('runs/w7-cells/code.json');
  const w7r = json<Record<'A' | 'B2', { all: E11Cell }>>('runs/w7-cells/tally.json');
  type HandArm = { rows: number; secondaryWhileOwnHeldGivesResult: number };
  const w7h = json<{ arms: Record<string, HandArm> }>('runs/w7-cells/hand-count.json').arms;
  const hA = w7h['A (fresh-base), Q1-Q11']!, hB = w7h['B2 (w7b2), Q1-Q11']!, hBn = w7h['B2 (w7b2), Q12-Q13']!;
  const cellPct = (a: 'A' | 'B2') => Math.round((w7r[a].all.supported / w7r[a].all.n) * 100);
  add({ id: 'writer-w7',
    statement: `On ten tuning questions, the table change raised the found named studies a report cites from ${w7.A.namedCited} to ${w7.B2.namedCited} of ${w7.A.namedFound}, cut numbers not found in the cited passages from ${w7.A.flags} to ${w7.B2.flags} and re-asks from ${w7.A.reAsked} to ${w7.B2.reAsked} of ${w7.A.reports}, and empty key-studies cells on the five questions outside drug trials from ${w7.A.emptyCellsNonTrial} to ${w7.B2.emptyCellsNonTrial}; blind readers marked ${w7r.A.all.supported} of ${w7r.A.all.n} key-studies cells supported before (${cellPct('A')}%) and ${w7r.B2.all.supported} of ${w7r.B2.all.n} after (${cellPct('B2')}%); a hand count found ${hA.secondaryWhileOwnHeldGivesResult} and ${hB.secondaryWhileOwnHeldGivesResult} result cells citing a secondary source while a held source of the study's own gave the result`,
    value: `cited ${w7.A.namedCited}→${w7.B2.namedCited} of ${w7.A.namedFound}; cells ${w7r.A.all.supported}/${w7r.A.all.n}→${w7r.B2.all.supported}/${w7r.B2.all.n}`, run: 'evals/runs/w7-cells (code.json, tally.json, hand-count.json; labels in w7-cells-readers)',
    countedOn: `the same saved evidence for both settings (evals/runs/tuning-on-1), one report per question; readers on the key-studies cells of 4 of the questions (sources instrument); the hand count on ${hA.rows} and ${hB.rows} rows, plus ${hBn.rows} on two new questions (${hBn.secondaryWhileOwnHeldGivesResult} there)`, countedBy: 'code, hand-checked',
    limit: 'Tuning questions, one report each: the writer was changed on these. The readers\' ranges overlap, so the cells show no loss, not a gain. Cited means a sentence cites a source the named-study search matched to the study.' },
  [String(w7.A.namedCited), String(w7.B2.namedCited), String(w7.A.namedFound), String(w7.A.flags), String(w7.B2.flags), String(w7.A.reAsked), String(w7.B2.reAsked), String(w7.A.reports), String(w7.A.emptyCellsNonTrial), String(w7.B2.emptyCellsNonTrial),
    ...rateFigures({ k: w7r.A.all.supported, n: w7r.A.all.n }), ...rateFigures({ k: w7r.B2.all.supported, n: w7r.B2.all.n }), String(hA.secondaryWhileOwnHeldGivesResult), String(hB.secondaryWhileOwnHeldGivesResult), String(hA.rows), String(hB.rows), String(hBn.rows)]);

  add({ id: 'writer-left-out',
    statement: `With the shipped writer, ${w7.B2.namedFound - w7.B2.namedCited} of the ${w7.B2.namedFound} named studies the search found on ten tuning questions are not cited by the report`,
    value: `${w7.B2.namedFound - w7.B2.namedCited}/${w7.B2.namedFound}`, run: 'evals/runs/w7-cells (code.json, arm B2)',
    countedOn: 'one report per tuning question from the same saved evidence; a study counts as cited when a sentence cites a source the named-study search matched to it', countedBy: 'code',
    limit: 'A study can still be named in the text without a citation of its own source; this counts citations only. Tuning questions.' },
  [String(w7.B2.namedFound - w7.B2.namedCited), String(w7.B2.namedFound)]);

  // W8: a found named study's sources come ahead when the writer's input is cut. Two runs a side, same prompt and evidence.
  type W8Arm = W7Arm & { flagsNeither: number; flagsFoundIn: number; flagsName: number };
  const w8 = json<Record<'B2r1' | 'Tr1' | 'B2r2' | 'Tr2', W8Arm>>('runs/w8/code.json');
  const pool = (a: W8Arm, b: W8Arm, k: keyof W8Arm) => (a[k] as number) + (b[k] as number);
  const [bN, tN] = [pool(w8.B2r1, w8.B2r2, 'flagsNeither'), pool(w8.Tr1, w8.Tr2, 'flagsNeither')];
  const [bR, tR] = [pool(w8.B2r1, w8.B2r2, 'reAsked'), pool(w8.Tr1, w8.Tr2, 'reAsked')];
  const [bName, tName] = [pool(w8.B2r1, w8.B2r2, 'flagsName'), pool(w8.Tr1, w8.Tr2, 'flagsName')];
  const w8n = pool(w8.B2r1, w8.B2r2, 'reports');
  add({ id: 'writer-w8',
    statement: `Putting found named studies' sources first when the writer's input is cut raised the found named studies a report cites from ${w8.B2r1.namedCited} to ${w8.Tr1.namedCited} of ${w8.B2r1.namedFound} in one run and from ${w8.B2r2.namedCited} to ${w8.Tr2.namedCited} in a second; over both runs, numbers found in no cited passage and not a trial's name went from ${bN} to ${tN}, re-asked reports from ${bR} to ${tR} of ${w8n}, and trial-name flags stayed at ${bName} and ${tName}`,
    value: `cited ${w8.B2r1.namedCited}→${w8.Tr1.namedCited} and ${w8.B2r2.namedCited}→${w8.Tr2.namedCited} of ${w8.B2r1.namedFound}; neither-kind flags ${bN}→${tN}; re-asks ${bR}→${tR} of ${w8n}`,
    run: 'evals/runs/w8 (code.json)', countedOn: `six tuning questions (Q1, Q2, Q5, Q7, Q9, Q11), the same saved evidence and writer prompt in every setting, two runs a side; cited as in writer-w7`, countedBy: 'code',
    limit: 'Tuning questions. Kept under a rule restated after the first run, whose original clause (numbers not found do not rise: 1 to 3) it failed; both runs are reported.' },
  [w8.B2r1.namedCited, w8.Tr1.namedCited, w8.B2r1.namedFound, w8.B2r2.namedCited, w8.Tr2.namedCited, bN, tN, bR, tR, w8n, bName, tName, w8.B2r1.flags, w8.Tr1.flags].map(String));

  add({ id: 'writer-flag-variance',
    statement: `Two identical runs of the same writer (same prompt, same evidence, same six tuning questions) flagged ${w8.B2r1.flags} and ${w8.B2r2.flags} numbers found in no cited passage (${w8.B2r1.flagsNeither} and ${w8.B2r2.flagsNeither} of them neither elsewhere in the report nor a trial's name), re-asked ${w8.B2r1.reAsked} and ${w8.B2r2.reAsked} of ${w8.B2r1.reports} reports, and cited ${w8.B2r1.namedCited} and ${w8.B2r2.namedCited} of ${w8.B2r1.namedFound} found named studies`,
    value: `flags ${w8.B2r1.flags} vs ${w8.B2r2.flags}`, run: 'evals/runs/w8 (code.json, arms B2r1 and B2r2)', countedOn: 'six tuning questions, one report each per run', countedBy: 'code',
    limit: 'Six reports per run. It shows that a single run\'s flag count decides nothing: compare flag counts over repeated runs only.' },
  [w8.B2r1.flags, w8.B2r2.flags, w8.B2r1.flagsNeither, w8.B2r2.flagsNeither, w8.B2r1.reAsked, w8.B2r2.reAsked, w8.B2r1.reports, w8.B2r1.namedCited, w8.B2r2.namedCited, w8.B2r1.namedFound].map(String));

  // E20 and E20b: named-study search also asks preprints (the research package's experiment; counts from its summaries).
  type E20 = { e20: { questions: string[]; keptFromPreprintSearches: number; netSourcesAdded: number; namedFoundGained: number; expectedKeptChanged: number };
    e20b: { searchesAdded: number; keptFromThem: number; netSourcesAdded: number; lost: number; expectedKeptChanged: number } };
  const e20 = json<E20>('runs/e20/code.json');
  add({ id: 'retrieval-preprints',
    statement: `Asking preprints for each named study kept ${e20.e20.keptFromPreprintSearches} sources from those searches on ${e20.e20.questions.length} tuning questions (${e20.e20.netSourcesAdded} more in all) and found ${e20.e20.namedFoundGained} more named studies, so it was not kept; keeping only the study itself from that search (the shipped version) added ${e20.e20b.searchesAdded} searches and kept ${e20.e20b.keptFromThem} sources from them (${e20.e20b.netSourcesAdded} more in all), lost ${e20.e20b.lost}, and changed no expected record kept`,
    value: `as built +${e20.e20.keptFromPreprintSearches} sources, +${e20.e20.namedFoundGained} named; shipped +${e20.e20b.keptFromThem} sources, ${e20.e20b.lost} lost`,
    run: 'evals/runs/e20 (code.json, counted from the research package\'s E20 summaries)', countedOn: `tuning questions ${e20.e20.questions.join(', ')}, the plans that search preprints; the shipped version a free replay of the same answers`, countedBy: 'code',
    limit: 'Tuning questions show no gain: plans that search preprints already reach their famous papers with their own queries. The case for it rests on one live example (LK-99) and a probe. No held-out plan searches preprints.' },
  [e20.e20.keptFromPreprintSearches, e20.e20.netSourcesAdded, e20.e20b.netSourcesAdded, e20.e20.questions.length, e20.e20.namedFoundGained, e20.e20b.searchesAdded, e20.e20b.keptFromThem, e20.e20b.lost].map(String));

  // E21 and E22: the named-study source rules (the research package's free replays, rerun here at the commits named).
  const e21 = json<{ commit: string; savedRuns: number; pairs: number; decisionsChanged: number }>('runs/e21/code.json');
  add({ id: 'retrieval-e21',
    statement: `Reading titles through markup and never taking a notice for the paper changed ${e21.decisionsChanged} of ${e21.pairs.toLocaleString('en-GB')} title decisions on the ${e21.savedRuns} saved tuning runs`,
    value: `${e21.decisionsChanged} of ${e21.pairs} decisions changed`, run: 'evals/runs/e21 (code.json; the research package\'s E21 replay, rerun at c86f44d)', countedOn: `every (result title, named-study title) pair in the ${e21.savedRuns} saved tuning runs`, countedBy: 'code',
    limit: 'The tuning runs hold 3 titles with markup, none of them a named study\'s, so this shows only that nothing else moves; the markup cases are shown by tests on Valyu\'s own titles. Later title cuts (a footnote dagger, an arXiv id) change 4 decisions on the same runs, all to a match.' },
  [e21.decisionsChanged, e21.pairs.toLocaleString('en-GB'), e21.savedRuns].map(String));
  const e22 = json<{ commit: string; files: number; namedStudies: number; ownBefore: number; ownAfter: number; related: number; gained: number; lostBoth: number; labelsChanged: number; foundToNotFound: number; notFoundToFound: number; notFoundWithRelated: number }>('runs/e22/code.json');
  add({ id: 'retrieval-e22',
    statement: `Counting a source as a named study's own only when it is that study's report changed ${e22.labelsChanged} of ${e22.namedStudies} named-study labels on the saved tuning runs and examples (${e22.foundToNotFound} found to not found, each with related sources held; ${e22.notFoundToFound} not found to found); of ${e22.ownBefore} own-source matches, ${e22.related} became related, ${e22.gained} were gained and none was lost outright`,
    value: `${e22.labelsChanged} of ${e22.namedStudies} labels changed; own matches ${e22.ownBefore}→${e22.ownAfter}`, run: 'evals/runs/e22 (code.json; the research package\'s E22 replay, rerun at e13539a)', countedOn: `${e22.files} saved runs: tuning runs, the preprint and table experiments' runs, and the published examples`, countedBy: 'code',
    limit: 'The totals depend on which saved runs and examples exist when the replay runs: earlier runs of it counted 104 own matches. A registry record of another study whose title names this one is still accepted as its own, and a study given by a bare name cannot be matched to a web copy of its paper.' },
  [e22.labelsChanged, e22.namedStudies, e22.foundToNotFound, e22.notFoundToFound, e22.ownBefore, e22.related, e22.gained, e22.ownAfter, 104].map(String));

  // W10: the report writer's side of the own-report rule (its experiment; flags and re-asks recounted here).
  type W10Arm = { flags: number; flagsNeither: number; flagsName: number; reAsked: number; reports: number };
  const w10 = json<{ firstRun: { old: W10Arm; new: W10Arm }; q5: { old: W10Arm[]; new: W10Arm[] }; ownReportCited: { old: number; new: number; of: number } }>('runs/w10/code.json');
  const mean = (a: W10Arm[]) => a.reduce((n, x) => n + x.flagsNeither, 0) / a.length;
  const fmt = (x: number) => x.toFixed(2).replace(/0$/, '');
  add({ id: 'writer-w10',
    statement: `Giving the writer only a named study's own report as its source (others held as related) kept the studies whose own report a report cites at ${w10.ownReportCited.new} of ${w10.ownReportCited.of} (${w10.ownReportCited.old} before); in the first run, numbers found in no cited passage and not a trial's name went from ${w10.firstRun.old.flagsNeither} to ${w10.firstRun.new.flagsNeither}, re-asked reports from ${w10.firstRun.old.reAsked} to ${w10.firstRun.new.reAsked} of ${w10.firstRun.old.reports}; over four runs of each on the question where they rose, those flags averaged ${fmt(mean(w10.q5.old))} before and ${fmt(mean(w10.q5.new))} after`,
    value: `own cited ${w10.ownReportCited.old}→${w10.ownReportCited.new} of ${w10.ownReportCited.of}; neither-kind flags ${w10.firstRun.old.flagsNeither}→${w10.firstRun.new.flagsNeither}, then means ${fmt(mean(w10.q5.old))} and ${fmt(mean(w10.q5.new))}`,
    run: 'evals/runs/w10 (code.json; the W10 experiment runs w10 and w10q5 at a36a6627d7ad, flags and re-asks recounted by src/writer/w7-counts.ts)', countedOn: 'the five tuning questions whose writer input the rule changes (Q1, Q2, Q5, Q7, Q11), one run, then Q5 four times each; own reports cited is the writer experiment\'s own count under the new definition of own report, the flags and re-asks recounted by src/writer/w7-counts.ts',
    countedBy: 'code',
    limit: `Tuning questions. The first run failed its number-flag clause (${w10.firstRun.old.flagsNeither} to ${w10.firstRun.new.flagsNeither}, one more allowed); a repeat on the one question where they rose, under a rule fixed before it, settled it. Four of the five flags were figures the writer worked out, not copied.` },
  [w10.ownReportCited.old, w10.ownReportCited.new, w10.ownReportCited.of, w10.firstRun.old.flagsNeither, w10.firstRun.new.flagsNeither, w10.firstRun.old.reAsked, w10.firstRun.new.reAsked, w10.firstRun.old.reports, fmt(mean(w10.q5.old)), fmt(mean(w10.q5.new))].map(String));

  // W11: a rule that randomised evidence leads the answer. Tested once against clauses fixed before the runs; not shipped.
  type W11Arm = { replayCount: number; replaysWithPooledMetaInAnswer: number; tuningCount: number; q4AnswerChars: number; q9AnswerChars: number; reAsked: number; firstCutOff: number; neither: number };
  const w11 = json<Record<'A' | 'B', W11Arm>>('runs/w11/code.json');
  const q4Rise = `${(((w11.B.q4AnswerChars - w11.A.q4AnswerChars) / w11.A.q4AnswerChars) * 100).toFixed(1)}%`;
  add({ id: 'writer-evidence-rule',
    statement: `A rule that randomised evidence leads the answer was tested once and not shipped: at the shipped prompt, ${w11.A.replaysWithPooledMetaInAnswer} of 4 replays of the published dexamethasone task's evidence put the meta-analysis that pools cohort studies in the headline or answer, so the rule had nothing to remove; it also lengthened one answer by ${q4Rise} and raised re-asks from ${w11.A.reAsked} to ${w11.B.reAsked} of 6 and numbers the report checker found in no passage from ${w11.A.neither} to ${w11.B.neither}`,
    value: `published task: ${w11.A.replaysWithPooledMetaInAnswer} of 4 shipped-prompt replays; observational answer sentences beside randomised ${w11.A.replayCount}→${w11.B.replayCount} (replays), ${w11.A.tuningCount}→${w11.B.tuningCount} (tuning)`,
    run: 'evals/runs/w11 (code.json, recounted by src/writer/w11.ts from the slim copies in evals/runs/w11/slim.json)',
    countedOn: 'six tuning questions (Q1, Q2, Q4, Q5, Q7, Q9) one run per setting, and four replays per setting of the published dexamethasone task\'s saved evidence (writer only, no searches)',
    countedBy: 'code',
    limit: 'Blind readers were not run: the clauses fixed before the runs had already decided that the rule does not ship, so no reader result could change it. Single runs per question; the length, re-ask and flag margins are within what one run can vary by. The four replays are of the task the rule was written from, so they are in-sample; the published report came from one earlier run, and why it differed is not measured.' },
  ['0', '4', '6', q4Rise, String(w11.A.reAsked), String(w11.B.reAsked), String(w11.A.neither), String(w11.B.neither), String(w11.A.replaysWithPooledMetaInAnswer)]);

  // A study-label check, counted on saved reports; not built.
  const lc = json<{ reports: number; rows: number; broad: number; narrow: number }>('runs/label-check/code.json');
  add({ id: 'writer-label-check',
    statement: `A check on key-studies labels, not built, would fire on ${lc.narrow} of ${lc.rows} table rows in ${lc.reports} saved reports in its narrow form (a capitalised place or surname in the label that the row's cited sources lack but another held source has), and on ${lc.broad} in a broad form (any distinguishing word of the label missing from the row's cited sources)`,
    value: `narrow ${lc.narrow} / broad ${lc.broad} of ${lc.rows} rows`,
    run: 'evals/runs/label-check (code.json, counted by src/writer/label-check.ts)',
    countedOn: `every saved writer run and published task view, ${lc.reports} reports with ${lc.rows} key-studies rows; none held out`,
    countedBy: 'code',
    limit: `The narrow form was fitted after seeing where the check fired, so its ${lc.narrow} of ${lc.narrow} are in-sample. That those ${lc.narrow} are real mislabels is a reading by hand, not a blind one. A wrong name that appears in no held source cannot be caught by either form.` },
  [String(lc.narrow), String(lc.rows), String(lc.reports), String(lc.broad)]);

  // E23, the question read as clinical or not: failed its recall rule, not shipped. Recounted here from the research
  // package's scored rows, and the held-out check from the evaluation's own counts.
  type E23Row = { arm: 'before' | 'after'; question: string; kind: string | null; held: string[]; trialsSearches: number; valyuUsd: number };
  type E23Arm = { heldPerRepeat: number[]; held: number; runs: number; meanValyuUsd: number };
  const e23File = 'experiments/retrieval/e23/score-summary.json';
  const e23 = json<{ before: E23Arm; after: E23Arm; clause2: string; rows: E23Row[] }>(e23File);
  const e23Arm = (arm: 'before' | 'after') => {
    const rows = e23.rows.filter((r) => r.arm === arm);
    const seen = new Map<string, number>();
    const perRepeat = [0, 0];
    for (const r of rows) {
      const i = seen.get(r.question) ?? 0; // a question's first row is its first repeat
      seen.set(r.question, i + 1);
      perRepeat[i]! += r.held.length;
    }
    return { perRepeat, held: perRepeat[0]! + perRepeat[1]!, runs: rows.length, questions: seen.size, meanUsd: rows.reduce((n, r) => n + r.valyuUsd, 0) / rows.length };
  };
  const e23b = e23Arm('before'), e23a = e23Arm('after');
  for (const [mine, theirs] of [[e23b, e23.before], [e23a, e23.after]] as const) {
    if (mine.held !== theirs.held || mine.runs !== theirs.runs || mine.perRepeat.join() !== theirs.heldPerRepeat.join() || Math.abs(mine.meanUsd - theirs.meanValyuUsd) > 5e-6) throw new Error('E23: the recount from the rows differs from the summary');
  }
  const e23Read = new Set(e23.rows.filter((r) => r.arm === 'after' && r.kind === 'non_clinical').map((r) => r.question)).size;
  const e23Trials = e23.rows.filter((r) => r.arm === 'after' && r.kind === 'non_clinical').reduce((n, r) => n + r.trialsSearches, 0);
  const e23h = json<{ labelled: { clinical: number; non_clinical: number }; clinicalReadClinical: number; nonClinicalReadNonClinical: number }>('runs/e23-heldout/classify.json');
  const usd3 = (x: number) => `$${x.toFixed(3)}`;
  add({ id: 'retrieval-e23',
    statement: `Reading the question as clinical or not, and choosing its sources from that, held ${e23a.held} key records against ${e23b.held} before, summed over two runs of each of ${e23a.questions} questions labelled outside medicine, at a higher mean Valyu cost per run (${usd3(e23a.meanUsd)} against ${usd3(e23b.meanUsd)}), so it was not shipped. On the ${e23h.labelled.clinical + e23h.labelled.non_clinical} held-out questions it read all ${e23h.clinicalReadClinical} clinical ones as clinical, and the ${e23h.labelled.non_clinical} outside medicine as clinical too, under its in-doubt rule`,
    value: `${e23a.held} against ${e23b.held} key records`,
    run: `${e23File.replace(/^\.\.\//, '').replace(/^experiments\//, 'evals/experiments/')} (the research package's score.ts; recounted here from its rows) and evals/runs/e23-heldout (classify.json); the change is kept at tag record/90c8f15`,
    countedOn: `${e23a.questions} tuning and development questions labelled outside medicine, ${e23b.runs} saved runs before and ${e23a.runs} new runs after; the 13 held-out question texts, labelled by the evaluation before the classifier ran`,
    countedBy: 'code',
    limit: `Two runs a side: the per-run sums were ${e23b.perRepeat.join(' and ')} before and ${e23a.perRepeat.join(' and ')} after: the two ranges meet at 7. The before runs come from several earlier commits, and the key records of two questions were named after their before runs were seen, which can only favour before. The classifier read ${e23Read} of the ${e23a.questions} as outside medicine, and those runs made ${e23Trials} trial-registry searches. The cost is Valyu's only, per run. On the held-out set only ${e23h.labelled.non_clinical} question is outside medicine.` },
  [e23a.held, e23b.held, e23a.questions, usd3(e23a.meanUsd), usd3(e23b.meanUsd), e23h.labelled.clinical + e23h.labelled.non_clinical, e23h.clinicalReadClinical, e23h.labelled.non_clinical, ...e23b.perRepeat, ...e23a.perRepeat, e23Read, e23Trials, e23b.runs, 13].map(String));

  // A subgroup-figure check, counted on saved reports; not built. The one wrong group is a reading by hand.
  const sg = json<{ reports: number; candidates: number; fires: number; window: number }>('runs/subgroup-check/code.json');
  const SG_WRONG = 1; // read by hand from all the candidate sentences, not counted by code
  add({ id: 'writer-subgroup-check',
    statement: `In ${sg.reports} saved reports, ${sg.candidates} headline and answer sentences pair a ratio with a patient group; read by hand, ${SG_WRONG} gives the overall figure to a subgroup, and a check by proximity, not built, fires on ${sg.fires} of the ${sg.candidates} (no word of the group within ${sg.window} characters of the ratio in the cited passages)`,
    value: `${SG_WRONG} wrong of ${sg.candidates}; check fires on ${sg.fires}`,
    run: 'evals/runs/subgroup-check (code.json, counted by src/writer/subgroup-check.ts)',
    countedOn: `every saved writer run and published task view, ${sg.reports} reports; none held out`,
    countedBy: 'code, hand-checked',
    limit: `The ${SG_WRONG} wrong group comes from reading all ${sg.candidates} sentences by hand, not blind. The check's patterns and window were set while looking at these reports, so its rate is in-sample, and it is mostly false alarms: ${sg.fires} fires for ${SG_WRONG} wrong. A wrong group whose words happen to sit near the ratio cannot be caught.` },
  [String(sg.reports), String(sg.candidates), String(SG_WRONG), String(sg.fires), String(sg.window)]);

  // W4b: numbers not found added to the one re-ask. Not kept.
  const w4b = json<Record<'W4' | 'W4b', E11Code & { numberFlags: { flags: number } }>>('runs/w4b/code.json');
  const pctOf = (k: number, n: number) => Math.round((k / n) * 100);
  add({ id: 'writer-reask-numbers',
    statement: `Adding numbers not found to the writer's one re-ask cut those flags only from ${w4b.W4.numberFlags.flags} to ${w4b.W4b.numberFlags.flags} on ${w4b.W4.reports} reports, while re-asks rose from ${w4b.W4.reAsked} to ${w4b.W4b.reAsked} (${pctOf(w4b.W4.reAsked, w4b.W4.reports)}% to ${pctOf(w4b.W4b.reAsked, w4b.W4b.reports)}%) and mean writing time from ${Math.round(w4b.W4.meanSecs)} s to ${Math.round(w4b.W4b.meanSecs)} s; it was not kept`,
    value: `flags ${w4b.W4.numberFlags.flags}→${w4b.W4b.numberFlags.flags}; re-asks ${pctOf(w4b.W4.reAsked, w4b.W4.reports)}%→${pctOf(w4b.W4b.reAsked, w4b.W4b.reports)}%`, run: 'evals/runs/w4b (code.json)',
    countedOn: `the same ${w4b.W4.reports} saved evidence sets for both settings (ten tuning questions, two repeats)`, countedBy: 'code',
    limit: 'Tuning questions; the writer prompt of that time, not the shipped one.' },
  [String(w4b.W4.numberFlags.flags), String(w4b.W4b.numberFlags.flags), String(w4b.W4.reports), String(w4b.W4.reAsked), String(w4b.W4b.reAsked), `${pctOf(w4b.W4.reAsked, w4b.W4.reports)}%`, `${pctOf(w4b.W4b.reAsked, w4b.W4b.reports)}%`, String(Math.round(w4b.W4.meanSecs)), String(Math.round(w4b.W4b.meanSecs))]);

  // The readers on the "where the studies differ" section of the full-set reports.
  const lim = json<{ sentences: number; supported: number; partly: number; not: number; unanswered: number; statedMoreWidely: number }>('runs/w4c-full/limits.json');
  add({ id: 'writer-limits',
    statement: `On the tuning full set, blind readers marked ${lim.supported} of the ${lim.sentences} "where the studies differ" sentences supported, ${lim.partly} partly supported and ${lim.not} not supported (${lim.unanswered} unanswered)`,
    value: `${lim.supported}/${lim.sentences}`, run: 'evals/runs/w4c-full (limits.json; labels in w4c-full-readers)',
    countedOn: `the new-shape reports of the full-set comparison, one per tuning question, instrument ${instrumentOf('w4c-full')}`, countedBy: 'blind readers',
    limit: `Partly supported mostly means the right paper but another passage of it, or a finding stated more widely than its passage; a fixed pattern on the readers' reasons finds the second kind in ${lim.statedMoreWidely}, a floor. The writer prompt before the table change.` },
  [String(lim.supported), String(lim.sentences), String(lim.partly), String(lim.not), String(lim.unanswered), String(lim.statedMoreWidely)]);

  // What this evaluation cost, as last published (claims/spend-snapshot.json, written by site-build.ts --snapshot-spend).
  const spend = json<{ asOf: string; valyuUsd: number; modelUsd: number }>('claims/spend-snapshot.json');
  add({ id: 'evaluation-spend',
    statement: `The evaluation itself cost $${spend.modelUsd.toFixed(2)} in model calls and $${spend.valyuUsd.toFixed(2)} in Valyu searches as of ${spend.asOf}`,
    value: `$${spend.modelUsd.toFixed(2)} + $${spend.valyuUsd.toFixed(2)}`, run: 'evals/claims/spend-snapshot.json, written by site-build.ts --snapshot-spend from the spend logs (every paid call or run total), which stay on the machine that ran the evaluation and are not in the repo',
    countedOn: `every paid call the evaluation made, up to ${spend.asOf}`, countedBy: 'code',
    limit: 'Model calls at list price (batch calls at the batch price); Valyu at its price per result. Excludes the service\'s own tasks, which are costed per task.' },
  [...usd(spend.modelUsd), ...usd(spend.valyuUsd), ...usd(spend.modelUsd + spend.valyuUsd), spend.asOf]);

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
    run: 'evals/runs/reliability.json (built from the fault tests\' own output, which the test run writes)', countedOn: 'one test per fault row, each proving its fault fired', countedBy: 'code',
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
  // E3, E12 and E10 ran at commits that are not in the submitted history (evals/history/commit-map.json lists them).
  const EARLY_CODE = ' The code these runs used is an early state that is not in the submitted repository.';
  const TUNING_LIMIT = 'Tuning set: the questions these choices were tuned on, so the figures favour the chosen settings; key records and landmark studies named by us before the runs; our scorer.';
  const tuning = (id: string, e: string, statement: string, value: string, countedOn: string, figures: (string | number)[], extra = '') =>
    add({ id, statement, value, run: `evals/runs/tuning-recount (rows.json, recounted from the research package's ${e.toUpperCase()} run folders)`, countedOn, countedBy: 'code', limit: `${TUNING_LIMIT}${extra}` }, figures.map(String));

  const e3 = { model: both('e3', 'model'), code: both('e3', 'code'), named: both('e3', 'named'), titles: both('e3', 'titles') };
  tuning('tuning-e3-e12', 'e3', `Key studies kept over two repeats: families chosen by the model ${e3.model.found}, fixed by code ${e3.code.found}, plus named-study search ${e3.named.found}, plus title search ${e3.titles.found}, each of ${e3.named.total}`,
    `${e3.model.found} / ${e3.code.found} / ${e3.named.found} / ${e3.titles.found} of ${e3.named.total}`, '10 tuning questions × 2 repeats', [e3.model.found, e3.code.found, e3.named.found, e3.titles.found, e3.named.total], EARLY_CODE);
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
    `A ${span(e10.A)}, B ${span(e10.B)}, C ${span(e10.C)} of ${e10n}`, '10 tuning questions, full runs', [...e10.A, ...e10.B, ...e10.C, e10n], EARLY_CODE);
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
    [deep.records, today.records, deep.recordsTotal, deep.landmarks, today.landmarks, LANDMARK_TOTAL, 15, 10, 6, 9], ' One repeat; cost per setting was printed by the run script, not saved, so it is not stated here.');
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
    '10 tuning questions × 3 repeats (the fixed pipeline), each pair of repeats', [vFlips, vPairs], EARLY_CODE);
  for (const c of claims) {
    const raw = RAW_NOT_HERE.find((r) => r.ids.includes(c.id));
    if (raw) c.limit = `${c.limit} ${raw.note}`;
  }
  return claims;
}

const NUMBER = /\$?\d[\d,]*(?:\.\d+)?%?/g;
const IGNORED = (tok: string) => /^(19|20)\d\d$/.test(tok) || /^\d$/.test(tok); // years, single digits (lists, "one of")

/**
 * A design or setting value a document prints (a cap, a price, a chunk size, an HTTP code, a version): not a
 * measurement, so no claim holds it. It is allowed only on a line of that file that also holds the phrase, so the same
 * digits anywhere else are still checked. Kept in claims/settings.json, each with its reason.
 */
export type Setting = { file: string; figure: string; phrase: string; why: string };

/**
 * Problems with a piece of prose: numbers no claim holds, words we never use, and comparisons without the note.
 * `allow` passes a number on one line only (claims/settings.json); a number a claim holds passes anywhere.
 */
export function checkProse(text: string, claims: Claim[], allow: (figure: string, line: string) => boolean = () => false): string[] {
  const allowed = new Set(claims.flatMap((c) => c.figures.map((f) => f.replace(/,/g, ''))));
  const problems: string[] = [];
  // Code (a prompt hash, a command, a path) is not a claim: fenced blocks and `inline code` are skipped.
  // A fenced block becomes as many empty lines, so each prose line keeps its place beside the line as written; a
  // setting's phrase is looked for in the line as written (it may be code, such as an error name).
  const prose = text.replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, '')).replace(/`[^`\n]*`/g, ' ');
  const written = text.split('\n');
  const reported = new Set<string>();
  for (const [i, line] of prose.split('\n').entries()) {
    for (const raw of line.match(NUMBER) ?? []) {
      const tok = raw.replace(/,+$/, ''); // a list's comma after the number is not part of it
      const t = tok.replace(/,/g, '');
      if (IGNORED(t) || allowed.has(t) || allow(tok, written[i]!) || reported.has(tok)) continue;
      reported.add(tok);
      problems.push(`number not in claims/numbers.json: ${tok}`);
    }
  }
  const lower = text.toLowerCase();
  for (const w of NEVER_SAY) if (new RegExp(`\\b${w}\\b`).test(lower)) problems.push(`word we never use: "${w}"`);
  for (const w of NEEDS_LIKE_FOR_LIKE_NOTE) {
    if (new RegExp(`\\b${w}\\b`).test(lower) && !/like for like|like-for-like/.test(lower)) problems.push(`"${w}" without a like-for-like note`);
  }
  return problems;
}

/**
 * A whole document checked as checkProse does, with the settings named for that file (its path from app/). Also
 * returns the settings for the file that matched no line: a stale entry must go, or it could pass a real figure later.
 */
export function checkDocument(file: string, text: string, claims: Claim[], settings: Setting[]): { problems: string[]; unused: Setting[] } {
  const mine = settings.filter((s) => s.file === file);
  const used = new Set<Setting>();
  const problems = checkProse(text, claims, (figure, line) => {
    const s = mine.find((x) => x.figure === figure && line.toLowerCase().includes(x.phrase.toLowerCase()));
    if (s) used.add(s);
    return s !== undefined;
  });
  return { problems, unused: mine.filter((s) => !used.has(s)) };
}

/** The documents checked in full: every number in them is a claim or a setting named for its line. */
export const CHECKED_DOCUMENTS = ['README.md', 'docs/evaluation.md', 'docs/experiments.md', 'docs/api.md', 'docs/setup.md', 'docs/research.md', 'docs/system.md', 'docs/scaling.md', 'docs/limitations.md'];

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
    const a = process.argv.indexOf('--as');
    const as = a > 0 ? process.argv[a + 1]! : relative(root('..'), resolve(file)).replace(/\\/g, '/');
    const settings = json<{ settings: Setting[] }>('claims/settings.json').settings;
    const { problems, unused } = checkDocument(as, text, json<{ claims: Claim[] }>('claims/numbers.json').claims, settings);
    const stale = s > 0 ? [] : unused.map((u) => `setting matches no line of ${as}: ${u.figure} ("${u.phrase}")`);
    const all = [...problems, ...stale];
    console.log(all.length ? all.join('\n') : `ok: every number in ${as} is a claim or a named setting`);
    if (all.length) process.exitCode = 1;
  } else {
    // Written beside the file and renamed over it, so a test reading the file while it is rebuilt never sees half of it.
    writeFileSync(root('claims/numbers.json.tmp'), JSON.stringify({ about: 'Built by evals/src/claims.ts from the committed runs. Every public number appears here with its run, what it was counted on, who counted it, and the limit that must sit beside it.', neverSay: NEVER_SAY, needsLikeForLikeNote: NEEDS_LIKE_FOR_LIKE_NOTE, claims: buildClaims() }, null, 1) + '\n');
    renameSync(root('claims/numbers.json.tmp'), root('claims/numbers.json'));
    console.log('claims/numbers.json rebuilt');
  }
}
