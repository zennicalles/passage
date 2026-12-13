// Writer-side replay at $0: re-renders and re-checks saved runs with the current render.ts and check.ts, from the
// writer's saved sentences. No model or Valyu call. Prints, per run, the "numbers not found" flags before (as stored)
// and after, and writes the new Markdown beside a copy of the old for the runs named in --show.
//
//   node evals/experiments/writer/replay-render.ts <runs dir> <out dir> [--show Q2-A-r1,Q7-A-r1]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SearchRecord, Source, SourceFamily, WrittenSentence } from '@research-service/shared';
import { buildReport } from '../../../packages/research/src/render.ts';

const [runsDir, outDir, ...rest] = process.argv.slice(2);
if (!runsDir || !outDir) throw new Error('usage: replay-render.ts <runs dir> <out dir> [--show a,b]');
const show = new Set((rest[rest.indexOf('--show') + 1] ?? '').split(',').filter(Boolean));
mkdirSync(outDir, { recursive: true });

const FAMILY_OF: Record<string, SourceFamily> = {
  'valyu/valyu-pubmed': 'papers',
  'valyu/valyu-arxiv': 'preprints',
  'valyu/valyu-clinical-trials': 'trials',
  'valyu/valyu-patents': 'patents',
  'valyu/valyu-drug-labels': 'drug_labels',
  'valyu/valyu-chembl': 'compounds',
};
interface SavedCall {
  options: { includedSources?: string[]; searchType?: string };
  results: number;
  warnings?: unknown[];
}
const familyOf = (c: SavedCall): SourceFamily =>
  c.options.searchType === 'web' ? 'web' : (FAMILY_OF[c.options.includedSources?.[0] ?? ''] ?? 'papers');

const rows: string[] = [];
let before = 0;
let after = 0;
let flagged = 0;
const flagLines: string[] = [];
for (const dir of readdirSync(runsDir).sort()) {
  const resultPath = join(runsDir, dir, 'result.json');
  if (!existsSync(resultPath)) continue;
  const result = JSON.parse(readFileSync(resultPath, 'utf8')) as {
    report?: { markdown: string; numbersNotFound: unknown[] };
    sources: Source[];
    sentences?: WrittenSentence[];
    headings?: string[];
  };
  if (!result.report || !result.sentences || !result.headings) continue;
  const calls = existsSync(join(runsDir, dir, 'valyu-calls.json'))
    ? (JSON.parse(readFileSync(join(runsDir, dir, 'valyu-calls.json'), 'utf8')) as SavedCall[])
    : [];
  const searches: Pick<SearchRecord, 'family' | 'status'>[] = calls.map((c) => ({ family: familyOf(c), status: c.results ? 'done' : 'empty' }));
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(dir)?.[1];
  const runPath = join(runsDir, dir, 'run.json');
  const question = existsSync(runPath) ? (JSON.parse(readFileSync(runPath, 'utf8')) as { question?: string }).question : undefined;
  const { report } = buildReport({
    sentences: result.sentences,
    headings: result.headings,
    sources: result.sources,
    searches,
    ...(day ? { searchedAt: `${day}T00:00:00.000Z` } : {}),
    ...(question ? { question } : {}),
  });
  before += result.report.numbersNotFound.length;
  after += report.numbersNotFound.length;
  const label = dir.replace(/^[\dT-]+-(?=Q)/, '');
  rows.push(`${label}\t${result.report.numbersNotFound.length}\t${report.numbersNotFound.length}\t${report.trialFlags?.length ?? 0}`);
  flagged += report.trialFlags?.length ?? 0;
  for (const f of report.trialFlags ?? []) flagLines.push(`${label} ${f.nctId} | ${f.sentence}`);
  if (show.has(label)) {
    writeFileSync(join(outDir, `${label}.old.md`), result.report.markdown);
    writeFileSync(join(outDir, `${label}.new.md`), report.markdown);
  }
  writeFileSync(join(outDir, `${label}.flags.json`), JSON.stringify({ before: result.report.numbersNotFound, after: report.numbersNotFound }, null, 1));
}
process.stdout.write(`${['run\tnumbers before\tnumbers after\ttrial flags', ...rows, `total\t${before}\t${after}\t${flagged}`].join('\n')}\n`);
writeFileSync(join(outDir, 'trial-flags.txt'), `${flagLines.join('\n')}\n`);
