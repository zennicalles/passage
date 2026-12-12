/* eslint-disable no-console -- a command-line script: it prints counts only */
// Counts the report checker's "numbers not found" flags (a number in a sentence that no passage the sentence cites
// holds) per arm and per question, from a writer comparison's for-evals folders. Counts only: no report text is written.
//   node --conditions=source src/writer/number-flags.ts --old <dir> --new <dir> --out <file.json>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Flag = { sentenceIndex: number; number: string; foundIn?: unknown; name?: unknown };
type Entry = { result?: { report: { numbersNotFound?: Flag[] } }; report?: { numbersNotFound?: Flag[] } };

export function countFlags(dir: string) {
  const perQuestion: Record<string, { flags: number; sentences: number; foundIn: number; name: number; neither: number }> = {};
  // Two layouts: <dir>/<Qid>-A-r1.json, or <dir>/<Qid>-A-r1-<label>/result.json (a writer replay).
  const entries = readdirSync(dir).sort().flatMap((f) => f.endsWith('.json') ? [{ key: f.replace(/\.json$/, ''), file: join(dir, f) }]
    : existsSync(join(dir, f, 'result.json')) ? [{ key: f.replace(/^(Q\d+-A-r\d+).*$/, '$1'), file: join(dir, f, 'result.json') }] : []);
  for (const { key, file } of entries) {
    const e = JSON.parse(readFileSync(file, 'utf8')) as Entry;
    const flags = (e.result ?? e).report?.numbersNotFound ?? [];
    perQuestion[key] = { flags: flags.length, sentences: new Set(flags.map((x) => x.sentenceIndex)).size,
      foundIn: flags.filter((x) => x.foundIn !== undefined).length, name: flags.filter((x) => x.name !== undefined).length, neither: flags.filter((x) => x.foundIn === undefined && x.name === undefined).length };
  }
  const v = Object.values(perQuestion);
  const total = (k: 'flags' | 'sentences' | 'foundIn' | 'name' | 'neither') => v.reduce((n, x) => n + x[k], 0);
  return { reports: v.length, flags: total('flags'), sentencesFlagged: total('sentences'), foundIn: total('foundIn'), name: total('name'), neither: total('neither'), perQuestion };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const [oldDir, newDir, out] = [flag('--old'), flag('--new'), flag('--out')];
  if (!oldDir || !newDir || !out) throw new Error('usage: --old <dir> --new <dir> --out <file.json>');
  const result = { old: countFlags(oldDir), new: countFlags(newDir) };
  writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
  for (const a of ["old", "new"] as const) { const r = result[a]; console.log(`${a}: ${r.flags} flags in ${r.sentencesFlagged} sentences; foundIn ${r.foundIn}, name ${r.name}, neither ${r.neither}`); }
}
