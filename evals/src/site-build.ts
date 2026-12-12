/* eslint-disable no-console -- a command-line script */
// Builds site/evals.json, the file the web app's /evals page reads, from the same committed run files as
// claims/numbers.json. Nothing on the page is typed by hand, and a test fails if the committed file differs from
// what this builds, or if a figure on it differs from its claim.
//   node --conditions=source src/site-build.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fill } from './site-fill.ts';
import { EvalsSite } from './site.ts';
import { wilson } from './stats.ts';

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const json = <T>(p: string) => JSON.parse(readFileSync(root(p), 'utf8')) as T;
const jsonl = <T>(p: string) => readFileSync(root(p), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

export const SITE_FILE = 'site/evals.json';
/** The evaluation's own spend as published: a dated snapshot of the spend logs, written only by --snapshot-spend, so a
 *  paid run does not change the page (or fail its test) until the figures are deliberately republished. */
export const SPEND_SNAPSHOT = 'claims/spend-snapshot.json';
export type SpendSnapshot = { asOf: string; valyuUsd: number; modelUsd: number; entries: number };

/** The spend logs' totals now. */
export function spendNow(): SpendSnapshot {
  const m = jsonl<{ costUsd: number }>('runs/spend.jsonl'), v = jsonl<{ costUsd: number }>('runs/valyu-spend.jsonl');
  return { asOf: new Date().toISOString().slice(0, 10), modelUsd: round(m.reduce((n, e) => n + e.costUsd, 0), 4), valyuUsd: round(v.reduce((n, e) => n + e.costUsd, 0), 4), entries: m.length + v.length };
}
/** The one switch for the page's raw-file downloads: null while the repository is private; set it to the public
 *  address of evals/runs (e.g. the repository's tree URL) and rebuild to turn the downloads on. */
export const RUNS_URL: string | null = null;
export const RETRIEVAL_RUN = 'heldout-1';
export const ON_REPEATS = ['heldout-1', 'heldout-1-on-r2', 'heldout-1-on-r3'];
/** Shown where a figure waits for the writer's final report shape, instead of "not measured yet". */
export const AFTER_SHAPE = 'Measured after the report shape is final.';

const rate = (k: number, n: number) => ({ k, n, rate: n ? k / n : 0, range: wilson(k, n) as [number, number] });
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export function buildSite(): EvalsSite {
  const run = json<{ runId: string; commit: string; startedAt: string }>(`runs/${RETRIEVAL_RUN}/run.json`);
  const retrieval = json<NonNullable<EvalsSite['retrieval']>>(`runs/${RETRIEVAL_RUN}/retrieval.json`);
  const onFound = ON_REPEATS.map((r) => json<{ arms: { on: { found: number } } }>(`runs/${r}/retrieval.json`).arms.on.found);
  const arms = retrieval.arms;
  const on = arms.on!, loop = arms.loop!;
  const nHeld = retrieval.perQuestion.length;

  const dr = json<{ nReports: number; completed: number; foundReachable: number; expectedReachable: number; credits: number; medianSecs: number }>('runs/deepresearch-heldout-1/summary.json');
  const drSecs = json<{ secs: number | null }[]>('runs/deepresearch-heldout-1/studies.json').map((s) => s.secs).filter((x): x is number => x !== null);
  const shape = json<{ reports: number; withTable: number; sources: number; sourcesWithExcerpt: number; sourcesWithDeepLink: number; sentences: number; sentencesUncited: number }>('runs/deepresearch-heldout-1/shape.json');
  const dep = json<{ summary: { tasks: number; outcomes: Record<string, number>; wallSecs: { median: number }; completedCostUsd: { mean: number; max: number } } }>('runs/deployed-run-1/scores.json').summary;
  const drUsd = dr.credits * 10 / 1600 / dr.nReports;

  const none = { studiesFound: null, supportedShare: null, rubric: null, newestEvidence: null };
  const outside: EvalsSite['outside'] = {
    product: 'Valyu DeepResearch (fast mode)', nQuestions: dr.nReports, notLikeForLike: true,
    ours: { label: 'Our pipeline, named-study search on', scores: { ...none, studiesFound: rate(on.found, on.total), meanCostUsd: null, meanSecs: null, failed: { k: 0, n: nHeld } } },
    theirs: { label: 'Valyu DeepResearch, fast mode, one run', scores: { ...none, studiesFound: rate(dr.foundReachable, dr.expectedReachable), meanCostUsd: round(drUsd), meanSecs: Math.round(drSecs.reduce((a, b) => a + b, 0) / drSecs.length), failed: { k: dr.nReports - dr.completed, n: dr.nReports } } },
    // Their stronger rows first, then ours; each says whether it is measured the same way for both.
    metrics: [
      { name: 'Report form', sameMethod: false, comparison: null,
        note: `Theirs: ${shape.withTable} of ${shape.reports} reports carry a table; ${shape.sourcesWithExcerpt} of ${shape.sources} sources come with an excerpt and ${shape.sourcesWithDeepLink} link to the passage itself. Ours: ${AFTER_SHAPE}` },
      { name: 'Sentences that cite a source', sameMethod: false, comparison: null,
        note: `Theirs: ${shape.sentences - shape.sentencesUncited} of ${shape.sentences} by our sentence split. Ours: every sentence cites a passage, enforced by code.` },
      { name: 'Expected studies found', sameMethod: true, comparison: null,
        note: `Ours ${on.found} of ${on.total} in each of ${onFound.length} repeats (counted on the sources the pipeline kept); theirs ${dr.foundReachable} of ${dr.expectedReachable} in one run (counted on the sources the report cites). Same questions, same scorer; ${on.total} studies is too few to call the gap.` },
      { name: 'Supported sentences', sameMethod: false, comparison: null,
        note: `Ours: ${AFTER_SHAPE} Theirs were judged against the full cited pages (cut to 12,000 characters), not the excerpts, so the two will not be compared on one scale.` },
      { name: 'Time and cost per report', sameMethod: false, comparison: null,
        note: `Theirs: median ${dr.medianSecs} s and $${drUsd.toFixed(3)} a report at Valyu's price. Ours, on the deployed service over ${dep.tasks} development questions: median ${Math.round(dep.wallSecs.median)} s and $${dep.completedCostUsd.mean.toFixed(3)} a completed task; held-out cost ${AFTER_SHAPE.toLowerCase()}` },
    ],
    shows: 'How a fixed, cited pipeline and Valyu\'s own research product fare on the same held-out questions, measure by measure.',
    doesNotShow: 'Which is better overall: theirs is built for a broader job, in its own time and output form, and was run once in its fast mode.',
  };

  const harness: EvalsSite['harness'] = {
    split: 'heldOut', nQuestions: nHeld,
    rows: [
      { id: 'on', label: 'Fixed pipeline, named-study search on', pipeline: 'fixed', writer: 'not run here',
        scores: { ...none, studiesFound: rate(on.found, on.total), meanCostUsd: round(on.meanCostUsd), meanSecs: Math.round(on.meanSecs), failed: { k: 0, n: nHeld } } },
      { id: 'loop', label: 'Agent loop with one search tool', pipeline: 'agent_one_tool', writer: 'not run here',
        scores: { ...none, studiesFound: rate(loop.found, loop.total), meanCostUsd: round(loop.meanCostUsd), meanSecs: Math.round(loop.meanSecs), failed: { k: 0, n: nHeld } } },
    ],
    comparisons: [],
    shows: 'On the held-out questions the loop finds as many expected studies as the fixed pipeline, at about the same retrieval cost.',
    doesNotShow: 'Report quality: these rows stop at retrieval. The fixed pipeline ships because each step is a saved, resumable unit, and because on a tuning question with an invented drug the loop wrote a report about another drug.',
  };

  const spend = json<SpendSnapshot>(SPEND_SNAPSHOT);
  const heldClaim = json<{ claims: { id: string; limit: string }[] }>('claims/numbers.json').claims;
  const limitOf = (id: string) => heldClaim.find((c) => c.id === id)!.limit;

  const base = {
    placeholder: false,
    runId: run.runId, commit: run.commit, ranAt: run.startedAt,
    runsUrl: RUNS_URL,
    rerun: 'cd evals && node --conditions=source src/claims.ts && node --conditions=source src/site-build.ts',
    retrieval,
    rubric: null,
    harness,
    outside,
    expertReview: null,
    cost: { runValyuUsd: round(spend.valyuUsd, 2), runModelUsd: round(spend.modelUsd, 2), spentAsOf: spend.asOf, perTaskMeanUsd: round(dep.completedCostUsd.mean), perTaskMaxUsd: round(dep.completedCostUsd.max) },
    limits: [limitOf('heldout-retrieval'), limitOf('deepresearch-heldout'), limitOf('deployed-run')],
    provisional: {
      retrieval: `Named-study search found ${onFound.join(', ')} of ${on.total} in its ${onFound.length} repeats; every other arm ran once.`,
      outside: `Report-quality measures for ours are ${AFTER_SHAPE.toLowerCase()}`,
    },
  };
  // questionSet, judge, blind readers and reliability come from site-fill, which reads their own run folders.
  return EvalsSite.parse(fill(base as unknown as Record<string, unknown>));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // node --conditions=source src/site-build.ts --snapshot-spend   (when publishing figures: dates the spend, then builds)
  if (process.argv.includes('--snapshot-spend')) { const s = spendNow(); writeFileSync(root(SPEND_SNAPSHOT), JSON.stringify(s, null, 1) + '\n'); console.log(`spend as of ${s.asOf}: model $${s.modelUsd.toFixed(2)}, Valyu $${s.valyuUsd.toFixed(2)}`); }
  writeFileSync(root(SITE_FILE), JSON.stringify(buildSite(), null, 1) + '\n');
  console.log(`${SITE_FILE} built from the runs`);
}
