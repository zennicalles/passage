// Packs a writer comparison for the evals scorer (evals/src/writer/compare.ts): <out>/old/<id>.json and
// <out>/new/<id>.json, each { result, question, costUsd, secs }. Cost and time are the writer calls only, in both arms.
//
// Old: a saved E10 run's own writer sentences, re-rendered with today's code (Sources list, as-of line, gaps), so the
// two arms differ in the writer's shape and prompt only. New: the replay-writer.ts output for the same evidence.
// Also prints, per report, the code-counted facts the W4 rule names: words outside the table (links removed),
// numbers not found, trial flags, writer calls.
//
//   node --conditions=source evals/experiments/writer/pack-for-evals.ts <e10 runs dir> <new runs dir> <label> <out dir> Q1-A-r1 ...
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PipelineResult, SearchRecord, Source } from '@research-service/shared';
import { buildReport } from '../../../packages/research/src/render.ts';

const [runsDir, newDir, label, outDir, ...ids] = process.argv.slice(2);
if (!runsDir || !newDir || !label || !outDir || !ids.length) throw new Error('usage: pack-for-evals.ts <e10 dir> <new dir> <label> <out dir> Q1-A-r1 ...');

interface Call {
  maxOutputTokens: number;
  costUsd?: number;
  ms?: number;
}
const FAMILY_OF: Record<string, SearchRecord['family']> = { 'valyu/valyu-pubmed': 'papers', 'valyu/valyu-clinical-trials': 'trials', 'valyu/valyu-drug-labels': 'drug_labels', 'valyu/valyu-patents': 'patents', 'valyu/valyu-chembl': 'compounds', 'valyu/valyu-arxiv': 'preprints' };
const read = <T>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T;
const savedRun = (id: string) => join(runsDir!, readdirSync(runsDir!).find((d) => d.endsWith(`-${id}`))!);

/** Words a reader reads outside the key-studies table: links and the Sources list removed. */
export function wordsOutsideTable(markdown: string): number {
  const body = markdown.split(/^##\s+Sources\s*$/m)[0] ?? '';
  const text = body
    .split('\n')
    .filter((l) => !l.trim().startsWith('|'))
    .join(' ')
    .replace(/\[(P\d+)\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_|]/g, ' ');
  return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

const rows = ['id\tarm\twords outside table\tnumbers not found\ttrial flags\twriter calls\tcost USD\tsecs'];
for (const arm of ['old', 'new'] as const) mkdirSync(join(outDir, arm), { recursive: true });
for (const id of ids) {
  const from = savedRun(id);
  const question = read<{ question: string }>(join(from, 'run.json')).question;

  const old = read<PipelineResult>(join(from, 'result.json'));
  const oldCalls = read<Call[]>(join(from, 'model-calls.json')).filter((c) => c.maxOutputTokens === 16_000);
  const saved = read<{ options: { includedSources?: string[]; searchType?: string }; results: number }[]>(join(from, 'valyu-calls.json'));
  const searches = saved.map((c) => ({ family: c.options.searchType === 'web' ? ('web' as const) : (FAMILY_OF[c.options.includedSources?.[0] ?? ''] ?? 'papers'), status: c.results ? ('done' as const) : ('empty' as const) }));
  const { report } = buildReport({ headings: old.headings, sentences: old.sentences, sources: old.sources as Source[], question, searches, searchedAt: '2026-12-12T00:00:00.000Z' });
  const oldResult: PipelineResult = { ...old, report };
  const oldEntry = { result: oldResult, question, costUsd: oldCalls.reduce((n, c) => n + (c.costUsd ?? 0), 0), secs: oldCalls.reduce((n, c) => n + (c.ms ?? 0), 0) / 1000 };

  const nd = join(newDir, `${id}-${label}`);
  const fresh = read<PipelineResult>(join(nd, 'result.json'));
  const newCalls = read<Call[]>(join(nd, 'model-calls.json'));
  const newResult: PipelineResult = { outcome: fresh.outcome, report: fresh.report, sources: fresh.sources, sentences: fresh.sentences, headings: fresh.headings };
  const newEntry = { result: newResult, question, costUsd: newCalls.reduce((n, c) => n + (c.costUsd ?? 0), 0), secs: newCalls.reduce((n, c) => n + (c.ms ?? 0), 0) / 1000 };

  for (const [arm, e, calls] of [['old', oldEntry, oldCalls], ['new', newEntry, newCalls]] as const) {
    writeFileSync(join(outDir, arm, `${id}.json`), JSON.stringify(e));
    const r = e.result.report;
    rows.push([id, arm, wordsOutsideTable(r.markdown), r.numbersNotFound.length, r.trialFlags?.length ?? 0, calls.length, e.costUsd.toFixed(4), e.secs.toFixed(0)].join('\t'));
  }
}
writeFileSync(join(outDir, 'code-counts.tsv'), `${rows.join('\n')}\n`);
process.stdout.write(`${rows.join('\n')}\n`);
