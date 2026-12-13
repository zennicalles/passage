/* eslint-disable no-console -- a command-line script: its printed lines are counts, titles and costs */
// E20, before against after (rule in docs/experiments/retrieval.md): the shipped retrieval, arm "on", on tuning Q3, Q4, Q9
// (saved planner answers) and Q13 (W7's planner answer), with the preprints named search off, then on. The planner
// answer is replayed; every other model call and every search is cached by its exact request and shared by both
// runs, so only the new searches (and whatever they change downstream) differ, and only they are paid again.
// Run from evals:  node --conditions=source experiments/retrieval/e20/run.ts experiments/retrieval/e20
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import type { ModelClient, ModelRequest, ModelResponse, Source, ValyuClient, ValyuSearchOptions, ValyuSearchResponse } from '@research-service/shared';
import { PLANNER_SYSTEM, PLANNER_SYSTEM_STUDIES } from '../../../../packages/research/src/prompts.ts';
import { runRetrieval, type RetrievalRun } from '../../../../packages/research/src/retrieval.ts';
import { closeTitle } from '../../../../packages/research/src/select.ts';

const here = (p: string) => new URL(p, import.meta.url);
function envKey(name: string): string {
  if (process.env[name]) return process.env[name]!;
  const text = readFileSync(here('../../../../../.env'), 'utf8');
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

interface Q { id: string; question: string; plannerText: string }
const saved = (JSON.parse(readFileSync(here('../../../../packages/research/fixtures/plans/saved-plans.json'), 'utf8')) as { plans: Q[] }).plans;
const w7 = here('../w7/w7-Q13-A-r1/');
const q13Ledger = JSON.parse(readFileSync(new URL('ledger.json', w7), 'utf8')) as { ledger: { steps: [string, { value?: { text?: string } }][] } };
const QUESTIONS: Q[] = [
  ...saved.filter((p) => ['Q3', 'Q4', 'Q9'].includes(p.id)),
  {
    id: 'Q13',
    question: (JSON.parse(readFileSync(new URL('run.json', w7), 'utf8')) as { question: string }).question,
    plannerText: q13Ledger.ledger.steps.find(([k]) => k === 'plan-1-00')![1].value!.text!,
  },
];
const records = (JSON.parse(readFileSync(here('../../../questions/tuning-records.json'), 'utf8')) as {
  questions: { id: string; records: { kind: string; id: string; title: string; pmid?: string }[] }[];
}).questions;

const realValyu = createValyuClient({ apiKey: envKey('VALYU_API_KEY') });
const realModel = createAnthropicClient({ apiKey: envKey('ANTHROPIC_API_KEY') });
const spent = { valyu: 0, model: 0 };

/** Each distinct search is paid once; a repeat returns the same answer at no cost. */
const searchCache = new Map<string, Promise<ValyuSearchResponse>>();
const valyu: ValyuClient = {
  worstCaseUsd: (o) => realValyu.worstCaseUsd(o),
  search(query: string, options: ValyuSearchOptions, signal: AbortSignal) {
    const key = JSON.stringify([query, options]);
    const hit = searchCache.get(key);
    if (hit) return hit.then((r) => ({ ...r, costUsd: 0 }));
    const p = realValyu.search(query, options, signal).then((r) => ((spent.valyu += r.costUsd), r));
    searchCache.set(key, p);
    return p;
  },
};
function modelFor(plannerText: string): ModelClient {
  const cache = new Map<string, Promise<ModelResponse>>();
  return {
    worstCaseUsd: (r: ModelRequest) => realModel.worstCaseUsd(r),
    generate(request: ModelRequest, signal: AbortSignal) {
      if (request.system === PLANNER_SYSTEM || request.system === PLANNER_SYSTEM_STUDIES) {
        return Promise.resolve({ text: plannerText, usage: { inputTokens: 0, outputTokens: 0, thoughtsTokens: 0 }, modelVersion: 'saved', costUsd: 0, ms: 0, attempts: 1 });
      }
      const key = JSON.stringify(request);
      const hit = cache.get(key);
      if (hit) return hit.then((r) => ({ ...r, costUsd: 0 }));
      const p = realModel.generate(request, signal).then((r) => ((spent.model += r.costUsd), r));
      cache.set(key, p);
      return p;
    },
  };
}

const stripTitle = (t: string) => t.replace(/\s*\([^()]*\d{4}\)\s*$/, '');
function recordKept(sources: Source[], r: { kind: string; id: string; title: string; pmid?: string }): boolean {
  return sources.some(
    (s) =>
      (r.kind === 'doi' && (s.doi?.toLowerCase() === r.id.toLowerCase() || s.url.toLowerCase().includes(r.id.toLowerCase()))) ||
      (r.kind === 'nct' && s.card.kind === 'trial' && s.card.nctId === r.id) ||
      (r.pmid !== undefined && 'pmid' in s.card && s.card.pmid === r.pmid) ||
      closeTitle(s.title, stripTitle(r.title)),
  );
}

function summary(run: RetrievalRun, id: string) {
  const sources = run.selection.sources;
  const preprintNamed = run.searches.filter((s) => s.round === 1 && s.family === 'preprints' && run.plan.searches.some((p) => p.study && p.query === s.query && p.family === 'preprints'));
  return {
    searches: run.searches.length,
    sources: sources.length,
    named: run.namedStudies.map((n) => ({ name: n.name, origin: n.origin, status: n.status, kept: n.sourceIds.map((sid) => sources.find((s) => s.id === sid)?.title.slice(0, 70)) })),
    preprintNamed: preprintNamed.map((s) => ({ query: s.query.slice(0, 80), returned: s.resultCount ?? 0, keptFromIt: sources.filter((x) => x.foundBy.includes(s.id)).map((x) => x.title.slice(0, 70)) })),
    expectedKept: (records.find((q) => q.id === id)?.records ?? []).map((r) => ({ title: r.title.slice(0, 60), kept: recordKept(sources, r) })),
  };
}

const out = process.argv[2];
if (!out) throw new Error('usage: run.ts <out dir>');
mkdirSync(out, { recursive: true });
const report: Record<string, unknown> = {};
for (const q of QUESTIONS) {
  const model = modelFor(q.plannerText);
  const before0 = { ...spent };
  const before = await runRetrieval(q.question, {}, { arm: 'on', valyu, model, research: { preprintSearch: false } });
  const mid = { ...spent };
  const after = await runRetrieval(q.question, {}, { arm: 'on', valyu, model });
  const cost = {
    before: { valyu: +(mid.valyu - before0.valyu).toFixed(4), model: +(mid.model - before0.model).toFixed(4) },
    addedByAfter: { valyu: +(spent.valyu - mid.valyu).toFixed(4), model: +(spent.model - mid.model).toFixed(4) },
  };
  report[q.id] = { before: summary(before, q.id), after: summary(after, q.id), cost };
  console.log(`\n${q.id}: ${JSON.stringify(report[q.id], null, 1)}`);
  writeFileSync(join(out, `${q.id}-before.json`), JSON.stringify({ ...before, ledger: { ...before.ledger, steps: [...before.ledger.steps] } }) + '\n');
  writeFileSync(join(out, `${q.id}-after.json`), JSON.stringify({ ...after, ledger: { ...after.ledger, steps: [...after.ledger.steps] } }) + '\n');
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(report, null, 1) + '\n');
console.log(`\nspent: Valyu $${spent.valyu.toFixed(4)}, model $${spent.model.toFixed(4)}`);
