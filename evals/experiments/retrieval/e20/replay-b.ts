/* eslint-disable no-console -- a command-line script: its printed lines are counts and titles */
// E20b's free replay (rule in docs/experiments/retrieval.md): the shipped retrieval, arm "on", on Q3, Q4, Q9 and Q13, with every
// search answered from E20's saved runs and every model call from the pin's run (E20 "before"). Nothing is paid: a
// search or call that was never saved stops the replay. Compares the kept sources with the pin's.
// Run from evals:  node --conditions=source experiments/retrieval/e20/replay-b.ts
import { readFileSync, writeFileSync } from 'node:fs';
import type { ModelClient, ModelRequest, Source, ValyuClient, ValyuSearchOptions, ValyuSearchResponse } from '@research-service/shared';
import { valyuWorstCaseUsd } from '@research-service/providers';
import { GAP_SYSTEM, PLANNER_SYSTEM, PLANNER_SYSTEM_STUDIES, TITLE_SYSTEM } from '../../../../packages/research/src/prompts.ts';
import { runRetrieval, type RetrievalRun } from '../../../../packages/research/src/retrieval.ts';
import { isTheStudy } from '../../../../packages/research/src/select.ts';

const here = (p: string) => new URL(p, import.meta.url);
type Saved = RetrievalRun & { responses: Record<string, ValyuSearchResponse>; ledger: { steps: [string, { value?: { text?: string } }][] } };
const load = (f: string) => JSON.parse(readFileSync(here(f), 'utf8')) as Saved;
interface Q { id: string; question: string; plannerText: string }
const saved = (JSON.parse(readFileSync(here('../../../../packages/research/fixtures/plans/saved-plans.json'), 'utf8')) as { plans: Q[] }).plans;
const w7 = load('../w7/w7-Q13-A-r1/ledger.json');
const QUESTIONS: Q[] = [
  ...saved.filter((p) => ['Q3', 'Q4', 'Q9'].includes(p.id)),
  {
    id: 'Q13',
    question: (JSON.parse(readFileSync(here('../w7/w7-Q13-A-r1/run.json'), 'utf8')) as { question: string }).question,
    plannerText: w7.ledger.steps.find(([k]) => k === 'plan-1-00')![1].value!.text!,
  },
];
const records = (JSON.parse(readFileSync(here('../../../questions/tuning-records.json'), 'utf8')) as {
  questions: { id: string; records: { kind: string; id: string; title: string; pmid?: string }[] }[];
}).questions;

const key = (query: string, sources: readonly string[] | undefined) => `${query} | ${[...(sources ?? [])].join(',')}`;
// The same paper by its title: a paper a second search also returned may keep the other copy's link (abs, not pdf).
const sourceKey = (s: Source) => s.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const report: Record<string, unknown> = {};
let pass = true;
for (const q of QUESTIONS) {
  const pin = load(`${q.id}-before.json`);
  const e20 = load(`${q.id}-after.json`);
  const answers = new Map<string, ValyuSearchResponse>();
  for (const run of [pin, e20]) for (const s of run.searches) if (run.responses[s.id]) answers.set(key(s.query, s.includedSources), run.responses[s.id]!);
  const missing: string[] = [];
  const valyu: ValyuClient = {
    worstCaseUsd: valyuWorstCaseUsd,
    async search(query: string, options: ValyuSearchOptions) {
      const hit = answers.get(key(query, options.includedSources));
      if (!hit) {
        missing.push(query);
        throw new Error(`not saved: ${query}`);
      }
      return { ...hit, costUsd: 0 };
    },
  };
  const value = (name: string) => pin.ledger.steps.find(([k]) => k.startsWith(name))?.[1].value as { text?: string; proposed?: unknown[] } | undefined;
  // The gap step keeps what the model proposed, not its raw text; the reply is rebuilt from it.
  const gapText = () => (value('gap-1')?.proposed ? JSON.stringify({ studies: value('gap-1')!.proposed }) : undefined);
  const step = (name: string) => (name === 'gap-1' ? gapText() : value(name)?.text);
  const model: ModelClient = {
    worstCaseUsd: () => 0,
    async generate(request: ModelRequest) {
      const text =
        request.system === PLANNER_SYSTEM || request.system === PLANNER_SYSTEM_STUDIES
          ? q.plannerText
          : request.system === TITLE_SYSTEM
            ? step('titles-1')
            : request.system === GAP_SYSTEM
              ? step('gap-1')
              : undefined;
      if (text === undefined) throw new Error(`no saved answer for ${request.system.slice(0, 40)}`);
      return { text, usage: { inputTokens: 0, outputTokens: 0, thoughtsTokens: 0 }, modelVersion: 'saved', costUsd: 0, ms: 0, attempts: 1 };
    },
  };
  const b = await runRetrieval(q.question, {}, { arm: 'on', valyu, model });
  const pinKept = new Set(pin.selection.sources.map(sourceKey));
  const bKept = new Set(b.selection.sources.map(sourceKey));
  const added = b.selection.sources.filter((s) => !pinKept.has(sourceKey(s)));
  const lost = pin.selection.sources.filter((s) => !bKept.has(sourceKey(s)));
  const studies = (b.plan.studies ?? []).map((st) => ({ name: st.name, title: st.title }));
  const addedAreStudies = added.every((s) => studies.some((st) => isTheStudy(s.title, s.url, st)));
  const onlySearches = b.plan.searches.filter((s) => s.study?.only);
  const exp = records.find((r) => r.id === q.id)?.records ?? [];
  const keptExpected = (run: { selection: { sources: Source[] } }) => exp.filter((r) => run.selection.sources.some((s) => s.url.toLowerCase().includes(r.id.toLowerCase()) || s.doi?.toLowerCase() === r.id.toLowerCase())).length;
  const ok = missing.length === 0 && lost.length === 0 && addedAreStudies && keptExpected(b) === keptExpected(pin);
  pass &&= ok;
  report[q.id] = {
    ok,
    namedStudies: studies.map((s) => `${s.name}${s.title ? ' (title)' : ' (bare name)'}`),
    preprintsSearchesAdded: onlySearches.length,
    keptFromThem: b.selection.sources.filter((s) => s.foundBy.some((id) => b.searches.find((x) => x.id === id && onlySearches.some((o) => o.query === x.query && x.family === 'preprints')))).map((s) => s.title.slice(0, 80)),
    sources: `${pin.selection.sources.length} -> ${b.selection.sources.length}`,
    added: added.map((s) => s.title.slice(0, 80)),
    linkChanged: b.selection.sources.flatMap((s) => {
      const p = pin.selection.sources.find((x) => sourceKey(x) === sourceKey(s) && x.url !== s.url);
      return p ? [{ pin: p.url, b: s.url, samePassages: JSON.stringify(p.passages.map((x) => x.text)) === JSON.stringify(s.passages.map((x) => x.text)), passages: `${p.passages.length} -> ${s.passages.length}`, chars: `${p.passages.reduce((n, x) => n + x.text.length, 0)} -> ${s.passages.reduce((n, x) => n + x.text.length, 0)}`, pinStarts: p.passages.map((x) => x.text.slice(0, 60)), bStarts: s.passages.map((x) => x.text.slice(0, 60)) }] : [];
    }),
    lost: lost.map((s) => s.title.slice(0, 80)),
    expectedKept: `${keptExpected(pin)} -> ${keptExpected(b)}`,
    trail: b.namedStudies.map((n) => `${n.origin}:${n.status}:${n.name.slice(0, 50)}`),
    missing,
  };
  console.log(`\n${q.id}: ${JSON.stringify(report[q.id], null, 1)}`);
}
writeFileSync(here('replay-b-summary.json'), JSON.stringify(report, null, 1) + '\n');
console.log(`\nE20b replay: ${pass ? 'PASS' : 'FAIL'} (paid nothing)`);
