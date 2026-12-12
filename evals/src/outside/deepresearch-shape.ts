/* eslint-disable no-console -- a command-line script: its printed counts are the point */
// Counts, by code, how DeepResearch's held-out reports are built: how many carry a Markdown table, how many sources
// come with an excerpt and with a text-fragment link, and what share of report sentences cite nothing (our sentence
// split, score-deepresearch.ts; a trailing Sources or References list is not report text). Counts only: the saved
// outputs stay in the git-ignored .private folder.
//   node src/outside/deepresearch-shape.ts --run runs/deepresearch-heldout-1
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sentencesOf } from './score-deepresearch.ts';

type DrOutput = { output?: unknown; sources?: { snippet?: string; fragment?: string }[] };

const TABLE = /^\s*\|.*\|\s*$\n^\s*\|\s*:?-{3,}/m;
/** The report text before any closing Sources or References list. */
export const bodyOf = (md: string) => md.split(/^#{1,6}\s*(?:sources|references|bibliography)\b.*$/im)[0]!;

export function shapeOf(reports: DrOutput[]) {
  const md = reports.map((r) => (typeof r.output === 'string' ? r.output : ''));
  const sentences = md.flatMap((m) => sentencesOf(bodyOf(m)));
  const sources = reports.flatMap((r) => r.sources ?? []);
  return {
    reports: reports.length,
    withTable: md.filter((m) => TABLE.test(m)).length,
    sources: sources.length,
    sourcesWithExcerpt: sources.filter((s) => (s.snippet ?? '').trim()).length,
    sourcesWithDeepLink: sources.filter((s) => (s.fragment ?? '').trim()).length, // a text fragment or a PDF #search= link
    sourcesWithTextFragment: sources.filter((s) => (s.fragment ?? '').includes(':~:text=')).length,
    sentences: sentences.length,
    sentencesUncited: sentences.filter((s) => !s.cited.length).length,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const run = process.argv[process.argv.indexOf('--run') + 1];
  if (!run || !process.argv.includes('--run')) throw new Error('usage: --run <deepresearch run dir>');
  const dir = join(run, '.private');
  const reports = readdirSync(dir).filter((f) => /^q\d+\.json$/.test(f)).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as DrOutput);
  const shape = shapeOf(reports);
  writeFileSync(join(run, 'shape.json'), JSON.stringify(shape, null, 1) + '\n');
  console.log(JSON.stringify(shape));
}
