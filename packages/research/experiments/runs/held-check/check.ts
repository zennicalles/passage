/* eslint-disable no-console -- a command-line script: its printed lines are the point */
// Does Valyu hold the records our searches never returned? One exact-title search each: PubMed, then all sources.
import { writeFileSync } from 'node:fs';
import { createValyuClient } from '@research-service/providers';

const recs: [string, string][] = [
  ['10.1126/science.aah4046', 'Improving efficiency and stability of perovskite solar cells with photocurable fluoropolymers'],
  ['10.1038/ncomms15684', 'One-Year stable perovskite solar cells by 2D/3D interface engineering'],
  ['10.1038/nenergy.2016.30', 'High-power all-solid-state batteries using sulfide superionic conductors'],
  ['10.1002/anie.200703900', 'Li6PS5X: A Class of Crystalline Li-Rich Solids With an Unusually High Li+ Mobility'],
  ['10.1056/NEJM200104053441401', 'Efficacy and Safety of a Specific Inhibitor of the BCR-ABL Tyrosine Kinase in Chronic Myeloid Leukemia'],
];
const key = process.env.VALYU_API_KEY;
if (!key) throw new Error('VALYU_API_KEY not set');
const valyu = createValyuClient({ apiKey: key });
const out: unknown[] = [];
let cost = 0;
for (const [doi, title] of recs) {
  const tail = doi.toLowerCase().slice(3);
  for (const opts of [
    { includedSources: ['valyu/valyu-pubmed'], maxNumResults: 5, responseLength: 1000 },
    { searchType: 'all' as const, maxNumResults: 5, responseLength: 1000 },
  ]) {
    const r = await valyu.search(title, opts, new AbortController().signal);
    cost += r.costUsd;
    const results = r.results as unknown as { url?: string; doi?: string; title?: string; source?: string }[];
    const hit = results.findIndex((x) => `${x.url ?? ''} ${x.doi ?? ''}`.toLowerCase().includes(tail));
    const where = opts.includedSources ? 'pubmed' : 'all';
    const top = `${(results[0]?.title ?? '-').slice(0, 60)} [${results[0]?.source ?? ''}]`;
    console.log(`${doi} ${where}: ${hit >= 0 ? `HELD at rank ${hit + 1} (${results[hit]!.source})` : 'not in top 5'} | top: ${top}`);
    out.push({ doi, where, results: results.map((x) => ({ title: x.title, url: x.url, doi: x.doi, source: x.source })) });
  }
}
writeFileSync(new URL('./results.json', import.meta.url), JSON.stringify(out, null, 1));
console.log(`Valyu cost $${cost.toFixed(4)}`);
