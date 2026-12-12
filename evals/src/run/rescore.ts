/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Rebuilds a run's scores from its saved files, at $0 and with no network: anyone with the run folder can check
// that the numbers on the site follow from the outputs.
//   node src/run/rescore.ts <run folder>          writes <run folder>/retrieval.json
//   node src/run/rescore.ts <run folder> --check  exits 1 if the saved retrieval.json differs from a fresh rescore
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadQuestions } from '../questions/load.ts';
import type { Question } from '../questions/schema.ts';
import { summariseRetrieval } from '../retrieval/summarise.ts';
import { readRepeats } from './run-folder.ts';

export function rescore(dir: string, questions: Question[], heldOut: Set<string>): string {
  const repeats = readRepeats(dir);
  if (!repeats.length) throw new Error(`no question results in ${dir}`);
  return JSON.stringify(summariseRetrieval(questions, repeats, heldOut), null, 1) + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [dir, flag] = process.argv.slice(2);
  if (!dir) throw new Error('usage: node src/run/rescore.ts <run folder> [--check]');
  const split = JSON.parse(readFileSync(new URL('../../questions/split.json', import.meta.url), 'utf8')) as { heldOut: string[] };
  const fresh = rescore(dir, loadQuestions().questions, new Set(split.heldOut));
  const file = join(dir, 'retrieval.json');
  if (flag === '--check') {
    const same = existsSync(file) && readFileSync(file, 'utf8') === fresh;
    console.log(same ? 'retrieval.json matches a fresh rescore' : 'retrieval.json DIFFERS from a fresh rescore');
    process.exit(same ? 0 : 1);
  }
  writeFileSync(file, fresh);
  console.log(`wrote ${file}`);
}
