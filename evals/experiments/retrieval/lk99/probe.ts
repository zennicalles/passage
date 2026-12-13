/* eslint-disable no-console -- a command-line script: its printed lines are titles, urls and costs */
// Does Valyu hold the original LK-99 preprint (arXiv 2307.12008)? Direct searches with the product's preprints options
// (arXiv, bioRxiv, medRxiv, strict scope): by its title, by its arXiv id, and by the planner's name for it.
// Run from evals:  node --conditions=source experiments/retrieval/lk99/probe.ts
import { readFileSync } from 'node:fs';
import { createValyuClient } from '@research-service/providers';
import { FAMILY_SEARCH } from '../../../../packages/research/src/families.ts';

function envKey(name: string): string {
  if (process.env[name]) return process.env[name]!;
  const text = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}
const valyu = createValyuClient({ apiKey: envKey('VALYU_API_KEY') });
const queries = process.argv.length > 2 ? process.argv.slice(2) : [
  'The first room-temperature ambient-pressure superconductor',
  'arXiv 2307.12008',
  'Lee, Kim, Kwon LK-99 original preprint 2023',
];
let total = 0;
for (const q of queries) {
  const r = await valyu.search(q, { ...FAMILY_SEARCH.preprints, responseLength: 1000 }, new AbortController().signal);
  total += r.costUsd ?? 0;
  console.log(`\n"${q}"  cost $${(r.costUsd ?? 0).toFixed(4)}`);
  for (const x of r.results) console.log(`  ${String(x.source ?? '').padEnd(22)} ${JSON.stringify(x.title ?? '')}  ${x.url ?? ''}`);
}
console.log(`\nspent: Valyu $${total.toFixed(4)}`);
