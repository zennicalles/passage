/* eslint-disable no-console -- a command-line script */
// Applies the rule in runs/task3-example/RULE.md (committed before looking) to the held-out run heldout-1, and writes
// the example and the counter-case to runs/task3-example/example.json: the question, every named-study search the
// "on" arm ran (name, origin, the queries sent), the expected studies each arm found, and off / on / control per question.
//   node --conditions=source src/run/task3-example.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const json = <T>(p: string) => JSON.parse(readFileSync(root(p), 'utf8')) as T;

type ArmScore = { found: string[]; missed: string[]; total: number; costUsd: number; secs: number };
type QFile = { question: string; arms: Record<string, ArmScore> };
type Ledger = {
  namedStudies: { name: string; origin: string; title: string | null; searchIds: string[]; status: string }[];
  searches: { id: string; round: number; query: string; family: string }[];
};

const RUN = 'runs/heldout-1';
const ORIGIN: Record<string, string> = { plan: 'the plan', follow_up: "the first round's sources" };
// The held-out arms ran retrieval only: no report was written, so "cited or not" does not apply. Say what happened.
const OUTCOME: Record<string, string> = { found_not_cited: 'found; no report written in this run', found_cited: 'found; no report written in this run', not_found: 'not found', not_searched: 'not searched' };

export function describe(id: string) {
  const q = json<QFile>(`${RUN}/questions/${id}.r1.json`);
  const meta = json<{ perQuestion: { id: string; question: string }[] }>(`${RUN}/retrieval.json`).perQuestion.find((x) => x.id === id)!;
  const ledger = json<Ledger>(`${RUN}/.private/ledgers/${id}.on.r1.json`);
  const query = new Map(ledger.searches.map((s) => [s.id, s]));
  const arm = (a: string) => ({ found: q.arms[a]!.found, missed: q.arms[a]!.missed, foundOf: `${q.arms[a]!.found.length} of ${q.arms[a]!.total}`, costUsd: Math.round(q.arms[a]!.costUsd * 10000) / 10000, secs: Math.round(q.arms[a]!.secs) });
  return {
    id, question: meta.question,
    namedSearches: ledger.namedStudies.map((n) => ({
      name: n.name, from: ORIGIN[n.origin] ?? n.origin, matchedTitle: n.title, outcome: OUTCOME[n.status] ?? n.status,
      queries: n.searchIds.map((s) => query.get(s)).filter(Boolean).map((s) => ({ round: s!.round, family: s!.family, query: s!.query })),
    })),
    off: arm('off'), on: arm('on'), control: arm('control'),
  };
}

export function choose() {
  const ids = json<{ perQuestion: { id: string }[] }>(`${RUN}/retrieval.json`).perQuestion.map((x) => x.id).sort();
  const files = ids.map((id) => json<QFile>(`${RUN}/questions/${id}.r1.json`));
  const example = files.find((f) => f.arms.on!.found.some((s) => !f.arms.off!.found.includes(s)));
  const counter = files.find((f) => f.arms.on!.missed.length > 0);
  return { example: example?.question ?? null, counter: counter?.question ?? null };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const c = choose();
  const out = {
    rule: 'evals/runs/task3-example/RULE.md', run: 'evals/runs/heldout-1 (first run of every arm)',
    example: c.example ? { ...describe(c.example), studyOnlyOnFound: (() => { const d = describe(c.example!); return d.on.found.filter((s) => !d.off.found.includes(s)); })() } : 'no question meets rule 1',
    counter: c.counter ? describe(c.counter) : 'no question meets rule 2',
  };
  writeFileSync(root('runs/task3-example/example.json'), JSON.stringify(out, null, 1) + '\n');
  console.log(JSON.stringify(out, null, 1));
}
