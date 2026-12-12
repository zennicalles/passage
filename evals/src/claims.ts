/* eslint-disable no-console -- a command-line script */
// The numbers we stand behind in public. Every figure the README, the cost note or the evals page may state is built
// here from the committed run files (never typed by hand), with the run it came from, what it was counted on, who
// counted it, and the one sentence of limits that must sit beside it. A check then refuses prose that states a number
// not in this list, or uses a word we never use for these results.
//   node src/claims.ts                 rebuild claims/numbers.json from the runs
//   node src/claims.ts check <file.md> [--section "<heading text>"]   check prose (whole file, or one section)
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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
    ['dr-sample1', 'Valyu DeepResearch sentences (8 per held-out question), each with the excerpt Valyu returns for its cited sources', 'Not like for like: Valyu returns one short excerpt per source, while DeepResearch wrote from full pages, so this counts what a reader can check from the excerpt shown.'],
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
    limit: `Run as an outside benchmark only; it wrote no part of any report. Cost is Valyu's price (${perReportUsd.toFixed(3)} USD a report), not a raw API cost; ${hc.falseMisses.k} of ${hc.falseMisses.n} misses were false on hand check.` },
  [dr.completed, dr.nReports, dr.foundReachable, dr.expectedReachable, dr.found, dr.expected, dr.credits, dr.medianSecs, dr.minSecs, dr.maxSecs, 25, hc.falseMisses.k, hc.falseMisses.n].map(String)
    .concat(usd(dr.credits * 10 / 1600), usd(perReportUsd), pct(dr.foundReachable / dr.expectedReachable)));

  const rel = json<{ passed: boolean; fired: boolean }[]>('runs/reliability.json');
  const passed = rel.filter((r) => r.passed).length;
  add({ id: 'fault-rows', statement: `${passed} of ${rel.length} injected faults ended in their expected outcome`, value: `${passed}/${rel.length}`,
    run: 'evals/runs/reliability.json (from evals/runs/fault-tests.json)', countedOn: 'one test per fault row, each proving its fault fired', countedBy: 'code',
    limit: 'Faults are injected against fakes and the Firestore emulator, not the deployed service.' },
  [String(passed), String(rel.length)]);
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
