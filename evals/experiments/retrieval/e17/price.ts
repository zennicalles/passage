// E17 price check: one Contents call on 3 URLs, capped at $0.02. Prints status, length, source and cost only;
// no fetched text is kept.
//   node --conditions=source experiments/retrieval/e17/price.ts
import { readFileSync } from 'node:fs';
// valyu-js is the providers package's dependency, not this one's.
import { Valyu } from '../../../../packages/providers/node_modules/valyu-js/dist/index.mjs';

function envKey(name: string): string {
  if (process.env[name]) return process.env[name];
  const env = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = env.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

const urls = [
  'https://pubmed.ncbi.nlm.nih.gov/33095032',
  'https://www.nejm.org/doi/full/10.1056/NEJMoa1504720',
  'https://doi.org/10.1056/NEJMoa2022190',
];
const valyu = new Valyu(envKey('VALYU_API_KEY'));
const r = (await valyu.contents(urls, { responseLength: 'short', maxPriceDollars: 0.02 })) as {
  success: boolean;
  error?: string | null;
  total_cost_dollars?: number;
  results?: { url: string; status: string; length?: number; source?: string; price?: number; data_type?: string; source_type?: string; title?: string; content?: unknown; error?: string }[];
};
process.stdout.write(`success ${r.success}${r.error ? ` error ${r.error}` : ''}; total_cost_dollars ${r.total_cost_dollars}\n`);
for (const x of r.results ?? []) {
  const text = typeof x.content === 'string' ? x.content : '';
  const sections = ['Abstract', 'Methods', 'Results', 'Discussion', 'References'].filter((h) => new RegExp(`(^|\\n)#*\\s*${h}\\b`, 'i').test(text));
  process.stdout.write(
    `${x.status} ${x.url} | length ${x.length ?? '-'} | source ${x.source ?? '-'} | type ${x.data_type ?? '-'}/${x.source_type ?? '-'} | price ${x.price ?? '-'} | title ${(x.title ?? '').slice(0, 60)} | sections ${sections.join(',') || '-'}${x.error ? ` | error ${x.error}` : ''}\n`,
  );
}
