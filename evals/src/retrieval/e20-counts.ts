/* eslint-disable no-console -- a command-line script: it prints counts only */
// Counts only, from the research package's E20 (named-study search also asks preprints) and E20b (keeping only the study itself)
// summaries, which stay out of git because they hold source titles.
//   node --conditions=source src/retrieval/e20-counts.ts --dir <evals experiments/retrieval/e20> --out runs/e20/code.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Side = { sources: number; named: { status: string }[]; preprintNamed: { keptFromIt: string[] }[]; expectedKept: { kept: boolean }[] };
type B = { preprintsSearchesAdded: number; keptFromThem: string[]; sources: string; expectedKept: string; lost: string[] };

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const dir = flag('--dir'), out = flag('--out');
  if (!dir || !out) throw new Error('--dir <e20 run dir> --out <file>');
  const e20 = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8')) as Record<string, { before: Side; after: Side }>;
  const e20b = JSON.parse(readFileSync(join(dir, 'replay-b-summary.json'), 'utf8')) as Record<string, B>;
  const found = (s: Side) => s.named.filter((n) => n.status.startsWith('found')).length;
  const kept = (s: Side) => s.expectedKept.filter((x) => x.kept).length;
  const a = Object.entries(e20).map(([q, v]) => ({ q, sourcesBefore: v.before.sources, sourcesAfter: v.after.sources,
    keptFromPreprintSearches: v.after.preprintNamed.reduce((n, p) => n + p.keptFromIt.length, 0),
    namedFoundBefore: found(v.before), namedFoundAfter: found(v.after), expectedKeptBefore: kept(v.before), expectedKeptAfter: kept(v.after) }));
  const b = Object.entries(e20b).map(([q, v]) => {
    const [sb, sa] = v.sources.split(' -> ').map(Number) as [number, number];
    return { q, searchesAdded: v.preprintsSearchesAdded, keptFromThem: v.keptFromThem.length, sourcesBefore: sb, sourcesAfter: sa, lost: v.lost.length, expectedKept: v.expectedKept };
  });
  const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0);
  const result = {
    e20: { questions: a.map((x) => x.q), keptFromPreprintSearches: sum(a, (x) => x.keptFromPreprintSearches), netSourcesAdded: sum(a, (x) => x.sourcesAfter - x.sourcesBefore),
      namedFoundGained: sum(a, (x) => x.namedFoundAfter - x.namedFoundBefore), expectedKeptChanged: a.filter((x) => x.expectedKeptAfter !== x.expectedKeptBefore).length, perQuestion: a },
    e20b: { questions: b.map((x) => x.q), searchesAdded: sum(b, (x) => x.searchesAdded), keptFromThem: sum(b, (x) => x.keptFromThem), netSourcesAdded: sum(b, (x) => x.sourcesAfter - x.sourcesBefore),
      lost: sum(b, (x) => x.lost), expectedKeptChanged: b.filter((x) => { const [p, n] = x.expectedKept.split(' -> '); return p !== n; }).length, perQuestion: b },
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
  console.log(JSON.stringify({ e20: { ...result.e20, perQuestion: undefined }, e20b: { ...result.e20b, perQuestion: undefined } }));
}
