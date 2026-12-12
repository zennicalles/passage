/* eslint-disable no-console -- a command-line script */
// The judge's verdict by majority of three, where the third vote is asked only for sentences on which the first two
// disagree (the same result as three full runs, at about two runs' cost).
//   node src/judge/majority.ts --runs <run1> <run2> [<run3 on the splits>] --out <dir> [--not-judged <file.json>]
// Writes <dir>/labels.jsonl and <dir>/summary.json (label counts, splits between runs 1 and 2, not-judged count).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Label = string | null;
const verdicts = (dir: string) => new Map(readFileSync(join(dir, 'verdicts.jsonl'), 'utf8').split('\n').filter(Boolean)
  .map((l) => JSON.parse(l) as { id: string; verdict: { label: string } | null }).map((v) => [v.id, v.verdict?.label ?? null] as [string, Label]));

export function majorityOfThree(r1: Map<string, Label>, r2: Map<string, Label>, r3: Map<string, Label>) {
  const labels = new Map<string, Label>();
  const splits: string[] = [];
  const missingThird: string[] = [];
  for (const [id, a] of r1) {
    const b = r2.get(id) ?? null;
    if (a === b) labels.set(id, a);
    else {
      splits.push(id);
      if (!r3.has(id)) missingThird.push(id);
      const c = r3.get(id) ?? null;
      labels.set(id, c !== null && (c === a || c === b) ? c : null); // no two votes agree: no verdict
    }
  }
  return { labels, splits, missingThird };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = process.argv.indexOf('--runs');
  const runs: string[] = [];
  for (let i = r + 1; i < process.argv.length && !process.argv[i]!.startsWith('--'); i++) runs.push(process.argv[i]!);
  const out = process.argv[process.argv.indexOf('--out') + 1]!;
  if (r < 0 || runs.length < 2 || !process.argv.includes('--out')) throw new Error('usage: --runs <r1> <r2> [<r3>] --out <dir>');
  const { labels, splits, missingThird } = majorityOfThree(verdicts(runs[0]!), verdicts(runs[1]!), runs[2] ? verdicts(runs[2]) : new Map());
  if (missingThird.length) throw new Error(`run 3 lacks ${missingThird.length} split sentences: ${missingThird.join(', ')}`);
  const nj = process.argv.indexOf('--not-judged');
  const notJudged = nj > 0 ? (JSON.parse(readFileSync(process.argv[nj + 1]!, 'utf8')) as { notJudged: unknown[] }).notJudged.length : 0;
  const counts: Record<string, number> = {};
  for (const l of labels.values()) counts[String(l)] = (counts[String(l)] ?? 0) + 1;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'labels.jsonl'), [...labels].map(([id, label]) => JSON.stringify({ id, label })).join('\n') + '\n');
  const summary = { judgeRuns: runs.map((d) => d.replace(/\\/g, '/').split('/').pop()), judged: labels.size, notJudged, counts, splitsBetweenRuns1And2: { k: splits.length, n: labels.size } };
  writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1) + '\n');
  console.log(JSON.stringify(summary));
}
