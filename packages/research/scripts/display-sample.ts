// Builds display data for the web app from saved Valyu responses: a completed TaskView for the PCSK9 question, with
// the sources and passages exactly as parse and select produce them, plus one parsed source of each other card kind.
// The report's sentences are written by hand from the passages (no model call); the code renders and checks them.
//
//   node --conditions=source scripts/display-sample.ts <output folder>
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Source, TaskView, type SearchRecord, type SourceFamily, type WrittenSentence } from '@research-service/shared';
import { parseResult } from '../src/parse.ts';
import { buildReport } from '../src/render.ts';
import { selectSources } from '../src/select.ts';
import { searchStatus } from '../src/pipeline.ts';
import { fixtureIndex, loadFixture } from '../src/test-support/fixtures.ts';
import type { SearchResults } from '../src/valyu-result.ts';

const out = process.argv[2];
if (!out) throw new Error('usage: display-sample.ts <output folder>');

const QUESTION =
  'What does the evidence say about PCSK9 loss-of-function variants, LDL cholesterol and coronary heart disease, and did PCSK9 inhibitors reduce cardiovascular events?';

const plan = [
  { id: 'q1', question: 'Do people born with PCSK9 loss-of-function variants have lower LDL cholesterol and less coronary heart disease?', family: 'papers' as const },
  { id: 'q2', question: 'What did meta-analyses of PCSK9 inhibitor trials find for cardiovascular events, mortality and safety?', family: 'papers' as const },
  { id: 'q3', question: 'Which outcome trials of PCSK9 inhibitors are registered?', family: 'trials' as const },
  { id: 'q4', question: 'What did the published outcome trials report?', family: 'web' as const },
];

interface Planned {
  file: string;
  key: string;
  family: SourceFamily;
  subQuestionId?: string;
  trigger?: string;
}
const searches: Planned[] = [
  { file: 'plan-Q7-pubmed.json', key: 'search-1-00', family: 'papers', subQuestionId: 'q1' },
  { file: 'c-proprietary-Q7-pubmed+medrxiv.json', key: 'search-1-01', family: 'preprints', subQuestionId: 'q1' },
  { file: 'plan-Q7-pubmed-2.json', key: 'search-1-02', family: 'papers', subQuestionId: 'q2' },
  { file: 'plan-Q7-clinical-trials.json', key: 'search-1-03', family: 'trials', subQuestionId: 'q3' },
  { file: 'plan-Q7-web.json', key: 'search-1-04', family: 'web', subQuestionId: 'q4' },
  { file: 'r2trials-Q7-clinical-trials.json', key: 'search-2-00', family: 'trials', trigger: 'FOURIER' },
  { file: 'r2trials-Q7-clinical-trials-2.json', key: 'search-2-01', family: 'trials', trigger: 'ODYSSEY OUTCOMES' },
  { file: 'r2web-Q7-web.json', key: 'search-2-02', family: 'web', trigger: 'FOURIER' },
  { file: 'r2web-Q7-web-2.json', key: 'search-2-03', family: 'web', trigger: 'ODYSSEY OUTCOMES' },
];

const entry = (file: string) => {
  const e = fixtureIndex.find((f) => f.file === file);
  if (!e) throw new Error(`no fixture ${file}`);
  return e;
};
const results = (p: Planned): SearchResults => ({ searchId: p.key, results: loadFixture(p.file).results ?? [] });

const round1 = selectSources(searches.filter((s) => s.key.startsWith('search-1')).map(results));
const both = selectSources(searches.filter((s) => s.key.startsWith('search-2')).map(results), { prior: round1.sources });
const sources = both.sources;
const passages = sources.flatMap((s) => s.passages);

const records: SearchRecord[] = searches.map((p) => {
  const e = entry(p.file);
  const body = loadFixture(p.file);
  const response = { txId: null, results: body.results ?? [], costUsd: e.costUsd, warnings: body.warnings ?? [], ms: 0, attempts: 1 };
  const namedIn = p.trigger ? round1.passages.filter((x) => x.text.includes(p.trigger!.split(' ')[0]!)).map((x) => x.id).slice(0, 3) : [];
  return {
    id: p.key,
    round: p.key.startsWith('search-1') ? 1 : 2,
    ...(p.trigger ? { trigger: { name: p.trigger, namedIn } } : {}),
    ...(p.subQuestionId ? { subQuestionId: p.subQuestionId } : {}),
    query: e.query,
    family: p.family,
    includedSources: (e.options.includedSources as string[] | undefined) ?? [],
    status: searchStatus(response),
    resultCount: response.results.length,
    costUsd: e.costUsd,
    ms: 'ms' in e && typeof e.ms === 'number' ? Math.round(e.ms) : 0,
    warnings: response.warnings,
  };
});

/** The first passage (in source order) containing every snippet: sentences cite passages found by their words. */
const cite = (...snippets: string[]): string => {
  const found = passages.find((p) => snippets.every((s) => p.text.includes(s)));
  if (!found) throw new Error(`no passage has "${snippets.join('" + "')}"`);
  return found.id;
};
const say = (section: number, paragraph: number, text: string, ...ids: string[]): WrittenSentence => ({ text, passageIds: ids, section, paragraph });

const headings = ['Genetic evidence', 'Outcome trials of PCSK9 inhibitors', 'Mortality and safety'];
const sentences: WrittenSentence[] = [
  say(0, 0, 'In a cohort study of 3363 black subjects, 2.6 percent carried nonsense mutations in PCSK9, which were associated with a 28 percent reduction in mean LDL cholesterol and an 88 percent reduction in the risk of coronary heart disease.', cite('3363 black subjects', '88 percent')),
  say(0, 0, 'A pooled analysis of cohort studies found PCSK9 loss-of-function variants associated with 35 mg/dL lower LDL cholesterol in blacks and 13 mg/dL lower in whites.', cite('35 mg/dL', '13 mg/dL')),
  say(0, 1, 'A preprint that has not been peer reviewed sequenced 13,131 healthy people aged 70 years or older without coronary heart disease and found rare PCSK9 and APOB variants that lower LDL cholesterol.', cite('13,131 samples'), cite('## DISCUSSION', 'APOB')),
  say(1, 0, 'The FOURIER trial randomly assigned 27,564 patients with atherosclerotic cardiovascular disease who were taking statins to evolocumab or placebo.', cite('27,564 patients')),
  say(1, 0, 'At 48 weeks, evolocumab lowered LDL cholesterol by 59% compared with placebo, from a median of 92 to 30 mg per deciliter.', cite('At 48 weeks', '59%')),
  say(1, 0, 'The primary end point was reduced with evolocumab, with a hazard ratio of 0.85 (95% CI, 0.79 to 0.92).', cite('0.79 to 0.92')),
  say(1, 1, 'The ODYSSEY OUTCOMES trial randomized 18924 patients aged 40 years or older after an acute coronary syndrome to alirocumab or placebo.', cite('18924 number of participants')),
  say(1, 1, 'A primary end-point event occurred in 9.5% of the alirocumab group and 11.1% of the placebo group, a hazard ratio of 0.85 (95% CI, 0.78 to 0.93).', cite('903 patients (9.5%)')),
  say(2, 0, 'A meta-analysis of 35 randomized trials of alirocumab and evolocumab found no significant change in all-cause mortality (OR 0.71, 95% CI 0.47-1.09).', cite('all-cause mortality (OR: 0.71'), cite('Title: Effect of PCSK9 Inhibitors on Clinical Outcomes')),
  say(2, 0, 'In FOURIER, adverse events did not differ between the groups except injection-site reactions, which were more common with evolocumab (2.1% vs. 1.6%).', cite('injection-site reactions', '2.1% vs. 1.6%')),
];

const { report, check } = buildReport({ sentences, headings, sources });
if (!check.ok || check.numbersNotFound.length) throw new Error(`report check failed: ${JSON.stringify({ issues: check.issues, numbers: check.numbersNotFound })}`);

const valyuUsd = Math.round(records.reduce((n, r) => n + (r.costUsd ?? 0), 0) * 1e6) / 1e6;
const task = TaskView.parse({
  id: 'sample-pcsk9',
  status: 'completed',
  question: QUESTION,
  outcome: 'complete',
  createdAt: '2026-12-12T10:00:00.000Z',
  startedAt: '2026-12-12T10:00:01.000Z',
  finishedAt: '2026-12-12T10:01:30.000Z',
  version: 30,
  costUsd: valyuUsd,
  options: {},
  progress: { stage: 'done', message: 'Report ready', stepsDone: 14, plan, searches: records },
  cost: { spentUsd: valyuUsd, possiblyChargedUsd: 0, reservedUsd: 0, byKind: { valyuUsd, modelUsd: 0, computeUsd: 0 } },
  limits: { capUsd: 0.4, maxSteps: 30, maxRuntimeMs: 600000 },
  report,
  sources,
  pollAfterMs: 0,
});

// One parsed source of each card kind the PCSK9 question has none of.
const OTHER_KINDS: [string, string][] = [
  ['e1-labels-Q1-drug-labels.json', 'drug_label'],
  ['e1-patents-Q4-patents.json', 'patent'],
  ['e1-epo-Q4-patents-epo.json', 'patent'],
  ['e1-chemrxiv-Q3-chemrxiv.json', 'preprint'],
  ['e1-base-Q8-chembl+pubchem+web.json', 'other'],
];
const others = OTHER_KINDS.map(([file, kind], i) => {
  const picked = (loadFixture(file).results ?? []).find((r) => parseResult(r)?.card.kind === kind);
  if (!picked) throw new Error(`no ${kind} in ${file}`);
  const one = selectSources([{ searchId: `search-1-0${i}`, results: [picked] }]).sources[0]!;
  return Source.parse(one);
});

writeFileSync(join(out, 'task-completed-pcsk9.json'), JSON.stringify(task, null, 2) + '\n');
writeFileSync(join(out, 'sources-other-kinds.json'), JSON.stringify(others, null, 2) + '\n');
const kinds = (list: Source[]) => [...new Set(list.map((s) => s.card.kind))].join(', ');
process.stdout.write(
  `task: ${sources.length} sources (${kinds(sources)}), ${passages.length} passages, ${records.length} searches, ` +
    `${check.citationCheck.cited} citations, Valyu $${valyuUsd}\nother kinds: ${kinds(others)}\n`,
);
