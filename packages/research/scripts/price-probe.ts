// Asks Valyu what max_price each request shape needs, for free: every call sends max_price 0.01, so Valyu refuses it
// (not charged) and names the required minimum. Stops at once if any call succeeds (that one would have cost money).
//   node --conditions=source scripts/price-probe.ts <out.json> [rest]
// `rest` probes trials, web and pubmed+trials at n = 2, 4, 5, 6, 10 and appends to <out.json>.
import { commitGuard } from '../../../scripts/commit-guard.mjs';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// The probe names the commit it ran at; uncommitted code in what it reads stops it.
const { label: commit } = commitGuard({ paths: ['packages/research/src', 'packages/research/scripts', 'packages/research/fixtures', 'packages/shared/src', 'packages/providers/src', 'package.json', 'pnpm-lock.yaml', 'packages/research/package.json'] });

const req = createRequire(new URL('../../providers/package.json', import.meta.url));
const { Valyu } = (await import(pathToFileURL(req.resolve('valyu-js')).href)) as typeof import('valyu-js');
const env = readFileSync(new URL('../../../../.env', import.meta.url), 'utf8');
const key = process.env.VALYU_API_KEY ?? env.split(/\r?\n/).find((l) => l.startsWith('VALYU_API_KEY='))!.slice('VALYU_API_KEY='.length).trim();
const valyu = new Valyu(key);

const QUERY = 'PCSK9 inhibitors cardiovascular outcomes';
const rest = process.argv[3] === 'rest';
const COUNTS = rest ? [2, 4, 5, 6, 10] : [1, 2, 3, 4, 5, 6, 8, 10, 20];
const ALL_SHAPES: { name: string; options: Record<string, unknown> }[] = [
  ...['short', 4000, 12000].map((len) => ({ name: `pubmed len=${len}`, options: { includedSources: ['valyu/valyu-pubmed'], responseLength: len } })),
  { name: 'trials len=4000', options: { includedSources: ['valyu/valyu-clinical-trials'], responseLength: 4000 } },
  { name: 'web len=4000', options: { searchType: 'web', responseLength: 4000 } },
  { name: 'pubmed+trials len=4000', options: { includedSources: ['valyu/valyu-pubmed', 'valyu/valyu-clinical-trials'], responseLength: 4000 } },
];
const SHAPES = rest ? ALL_SHAPES.filter((s) => !s.name.startsWith('pubmed len')) : ALL_SHAPES;

type Row = { commit?: string; shape: string; maxNumResults: number; required?: number; error?: string };
const rows: Row[] = rest && existsSync(process.argv[2]!) ? (JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Row[]) : [];
for (const shape of SHAPES) {
  for (const n of COUNTS) {
    const r = await valyu.search(QUERY, { ...shape.options, maxNumResults: n, maxPrice: 0.01 } as never);
    if (r.success) {
      rows.push({ commit, shape: shape.name, maxNumResults: n, error: `SUCCEEDED (charged $${r.total_deduction_dollars}); stopped` });
      writeFileSync(process.argv[2]!, JSON.stringify(rows, null, 2));
      throw new Error(`a probe succeeded and was charged: ${shape.name} n=${n}`);
    }
    const m = /max_price >= ([\d.]+)/.exec(r.error ?? '');
    rows.push({ commit, shape: shape.name, maxNumResults: n, ...(m ? { required: Number(m[1]) } : { error: (r.error ?? '').slice(0, 200) }) });
    process.stdout.write(`${shape.name} n=${n}: ${m ? m[1] : r.error}\n`);
    await new Promise((res) => setTimeout(res, 1100));
  }
}
writeFileSync(process.argv[2]!, JSON.stringify(rows, null, 2));
