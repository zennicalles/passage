/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Rescores saved Valyu responses with this scorer, at no cost. Each saved file is one search, named
// "{experiment}-{question}-{time}-{n}.json". Prints found / expected for each configuration of experiments.
// Run: node src/retrieval/score-saved.ts <folder of saved responses>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { studiesFound } from './score.ts';

const dir = process.argv[2];
if (!dir) throw new Error('usage: node src/retrieval/score-saved.ts <folder of saved responses>');

type SmokeQuestion = { id: string; expected: { study: string; ids: Record<string, string> }[] };
const smoke: SmokeQuestion[] = JSON.parse(readFileSync(new URL('../../questions/smoke.json', import.meta.url), 'utf8')).questions;

const files = readdirSync(dir)
  .map((name) => ({ name, m: name.match(/^(.*)-(Q\d+)-\d+-\d+\.json$/) }))
  .filter((f) => f.m)
  .map((f) => ({ exp: f.m![1], question: f.m![2], data: JSON.parse(readFileSync(join(dir, f.name), 'utf8')) }));

const CONFIGS: Record<string, string[]> = {
  'plain search, keyword query': ['e1-base'],
  'plain search, question as typed': ['base-uncapped'],
  'PubMed only': ['e1-pubmed'],
  'PubMed with abstracts': ['c-abstracts'],
  'planned and routed': ['plan'],
  'planned + more round-1 results (control)': ['plan', 'wide'],
  'planned + follow-ups by name, web': ['plan', 'r2web'],
  'planned + follow-ups by name, trials': ['plan', 'r2trials'],
};

for (const [name, exps] of Object.entries(CONFIGS)) {
  let found = 0;
  let total = 0;
  let cost = 0;
  const detail: string[] = [];
  for (const q of smoke) {
    const searches = files.filter((f) => f.question === q.id && exps.includes(f.exp!));
    cost += searches.reduce((s, f) => s + Number(f.data.total_deduction_dollars ?? 0), 0);
    const r = studiesFound(q.expected, searches.flatMap((f) => f.data.results ?? []));
    found += r.found.length;
    total += q.expected.length;
    detail.push(`${q.id} ${r.found.length}/${q.expected.length}`);
  }
  console.log(`${name.padEnd(44)} ${found}/${total}  $${cost.toFixed(4)}  ${detail.join('  ')}`);
}
