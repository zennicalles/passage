/* eslint-disable no-console -- a command-line script: its printed lines are titles, urls, stated registry numbers and costs */
// Does a PubMed search by a registry record's acronym and NCT number return the trial's published paper, with that
// number stated in it (the rule that makes a paper the trial's linked paper)? The two completed trials the live
// dexamethasone report lists with no results posted. The product's PubMed options; three searches, about $0.005.
// Run from evals:  node --conditions=source experiments/retrieval/registry-paper/probe.ts
import { readFileSync } from 'node:fs';
import { createValyuClient } from '@research-service/providers';
import { FAMILY_SEARCH } from '../../../../packages/research/src/families.ts';
import { parseResult } from '../../../../packages/research/src/parse.ts';
import { statedTrial } from '../../../../packages/research/src/select.ts';

function envKey(name: string): string {
  if (process.env[name]) return process.env[name]!;
  const text = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}
const valyu = createValyuClient({ apiKey: envKey('VALYU_API_KEY') });
const queries = ['COVIDSTEROID2 NCT04509973', 'NCT04509973', 'HIGHLOWDEXA NCT04726098'];
let total = 0;
for (const q of queries) {
  const r = await valyu.search(q, FAMILY_SEARCH.papers, new AbortController().signal);
  total += r.costUsd ?? 0;
  console.log(`\n"${q}"  ${r.results.length} results, cost $${(r.costUsd ?? 0).toFixed(4)}`);
  for (const x of r.results) {
    const rec = parseResult(x);
    const nct = rec ? statedTrial(rec) : undefined;
    console.log(`  states ${(nct ?? '-').padEnd(12)} ${JSON.stringify(String(x.title ?? '').slice(0, 120))}  ${x.url ?? ''}`);
  }
}
console.log(`\nspent: Valyu $${total.toFixed(4)}`);
