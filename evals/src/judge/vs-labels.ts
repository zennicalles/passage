/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// The judge checked against the blind readers' settled labels, and against itself.
//   node src/judge/vs-labels.ts --labels <dir with labels.jsonl> --runs <judge run dir> <judge run dir> [<judge run dir>] --out <file>
// With several runs of the same judge on the same sentences: the flip rate between runs, and the majority verdict.
// Above a 5% flip rate the majority of three is the verdict that counts (plan §9.4).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { wilson as range } from '../stats.ts';

const wilson = (k: number, n: number) => ({ k, n, rate: n ? k / n : null, range: n ? range(k, n) : null });

type Label = string | null;
const read = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
const verdictsOf = (dir: string) => new Map(read(join(dir, 'verdicts.jsonl')).map((v) => [String(v.id), ((v.verdict as { label?: string } | null)?.label ?? null) as Label]));
const flagged = (l: Label) => l !== null && l !== 'supported';

export function majority(votes: Label[]): Label {
  const counts = new Map<Label, number>();
  for (const v of votes) counts.set(v, (counts.get(v) ?? 0) + 1);
  const [best, n] = [...counts].sort((a, b) => b[1] - a[1])[0]!;
  return n > votes.length / 2 ? best : null;
}

export function compare(labels: Map<string, Label>, runs: Map<string, Label>[]) {
  const ids = [...labels.keys()].sort();
  const flips = runs.length > 1 ? ids.filter((id) => new Set(runs.map((r) => r.get(id))).size > 1).length : null;
  const counted = new Map(ids.map((id) => [id, runs.length >= 3 ? majority(runs.map((r) => r.get(id) ?? null)) : runs[0]!.get(id) ?? null]));
  const readerFlagged = ids.filter((id) => flagged(labels.get(id)!));
  const readerSupported = ids.filter((id) => !flagged(labels.get(id)!));
  const caught = readerFlagged.filter((id) => flagged(counted.get(id)!)).length;
  const falseAlarms = readerSupported.filter((id) => flagged(counted.get(id)!)).length;
  return {
    n: ids.length, judgeRuns: runs.length, verdictCounted: runs.length >= 3 ? 'majority of three' : 'single run',
    sentencesChangedBetweenRuns: flips === null ? null : wilson(flips, ids.length),
    exactAgreement: wilson(ids.filter((id) => counted.get(id) === labels.get(id)).length, ids.length),
    readersFlaggedCaught: wilson(caught, readerFlagged.length),
    falseAlarmsOnReaderSupported: wilson(falseAlarms, readerSupported.length),
    disagreements: ids.filter((id) => counted.get(id) !== labels.get(id)).map((id) => ({ id, readers: labels.get(id), judge: counted.get(id) })),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (k: string) => process.argv[process.argv.indexOf(k) + 1];
  const r = process.argv.indexOf('--runs');
  const runs: string[] = [];
  for (let i = r + 1; i < process.argv.length && !process.argv[i]!.startsWith('--'); i++) runs.push(process.argv[i]!);
  if (!process.argv.includes('--labels') || r < 0 || !runs.length || !process.argv.includes('--out')) throw new Error('usage: --labels <dir> --runs <dir>... --out <file>');
  const labels = new Map(read(join(arg('--labels')!, 'labels.jsonl')).map((l) => [String(l.id), (l.label ?? null) as Label]));
  const result = { judgeRunDirs: runs.map((d) => d.replace(/\\/g, '/').split('/').pop()), ...compare(labels, runs.map(verdictsOf)) };
  writeFileSync(arg('--out')!, JSON.stringify(result, null, 1) + '\n');
  console.log(JSON.stringify({ ...result, disagreements: result.disagreements.length }, null, 1));
}
