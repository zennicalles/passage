/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Two blind readers' labels on the same sentences: their raw agreement, Cohen's kappa (with a seeded bootstrap 95%
// range), the sentences they split on (for a third reader), and the settled labels once the third has read them.
//   node src/judge/agree.ts --a <readerA dir> --b <readerB dir> --pairs <pairs.jsonl> --out <dir> [--c <tie-break dir>]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seededRng } from '../planted/mutate.ts';
import { wilson } from '../stats.ts';
import type { Verdict } from './judge.ts';

type Label = Verdict['label'];
const LABELS: Label[] = ['supported', 'partly', 'not'];

/** Cohen's kappa for two raters over the same items. 1 = perfect, 0 = what chance would give. */
export function cohenKappa(a: Label[], b: Label[]): number {
  const n = a.length;
  if (!n || n !== b.length) throw new Error('kappa needs two label lists of the same, non-zero length');
  const observed = a.filter((x, i) => x === b[i]).length / n;
  const expected = LABELS.reduce((sum, l) => sum + (a.filter((x) => x === l).length / n) * (b.filter((x) => x === l).length / n), 0);
  return expected === 1 ? 1 : (observed - expected) / (1 - expected);
}

/** 95% range for kappa by resampling sentences (2,000 seeded resamples, so the range repeats). */
export function kappaRange(a: Label[], b: Label[], seed = 'kappa'): [number, number] {
  const rng = seededRng(seed);
  const ks: number[] = [];
  for (let r = 0; r < 2000; r++) {
    const idx = a.map(() => Math.floor(rng() * a.length));
    const ka = idx.map((i) => a[i]!), kb = idx.map((i) => b[i]!);
    const k = cohenKappa(ka, kb);
    if (Number.isFinite(k)) ks.push(k);
  }
  ks.sort((x, y) => x - y);
  return [ks[Math.floor(0.025 * ks.length)]!, ks[Math.ceil(0.975 * ks.length) - 1]!];
}

export type Agreement = {
  n: number; agree: number; agreement: { k: number; n: number; rate: number; range: [number, number] };
  kappa: { value: number; range: [number, number] }; splits: string[]; unanswered: string[];
};

/** Agreement over the sentences both readers answered; the rest are listed, not dropped silently. */
export function agreement(a: Map<string, Label | null>, b: Map<string, Label | null>): Agreement {
  const ids = [...a.keys()].filter((id) => b.has(id)).sort();
  const both = ids.filter((id) => a.get(id) && b.get(id));
  const la = both.map((id) => a.get(id)!), lb = both.map((id) => b.get(id)!);
  const agree = both.filter((id) => a.get(id) === b.get(id)).length;
  return {
    n: both.length, agree,
    agreement: { k: agree, n: both.length, rate: both.length ? agree / both.length : 0, range: wilson(agree, both.length) },
    kappa: { value: cohenKappa(la, lb), range: kappaRange(la, lb) },
    splits: both.filter((id) => a.get(id) !== b.get(id)),
    unanswered: ids.filter((id) => !a.get(id) || !b.get(id)),
  };
}

/** The settled label: the two readers' shared label, else the third reader's, else none. */
export function settle(a: Map<string, Label | null>, b: Map<string, Label | null>, c: Map<string, Label | null>): Map<string, Label | null> {
  const out = new Map<string, Label | null>();
  for (const id of a.keys()) out.set(id, a.get(id) && a.get(id) === b.get(id) ? a.get(id)! : (c.get(id) ?? null));
  return out;
}

const labelsOf = (dir: string) =>
  new Map(readFileSync(join(dir, 'verdicts.jsonl'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l) as { id: string; verdict: Verdict | null })
    .map((r) => [r.id, r.verdict?.label ?? null] as const));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args: Record<string, string> = {};
  const rest = process.argv.slice(2);
  for (let i = 0; i < rest.length; i += 2) args[rest[i]!.replace(/^--/, '')] = rest[i + 1]!;
  const a = labelsOf(args.a!), b = labelsOf(args.b!);
  const agr = agreement(a, b);
  const pairs = readFileSync(args.pairs!, 'utf8').split('\n').filter(Boolean);
  const splitIds = new Set([...agr.splits, ...agr.unanswered]);
  // The split pairs carry the passages' full text: they go to the run's private, git-ignored folder.
  mkdirSync(join(args.out!, '.private'), { recursive: true });
  writeFileSync(join(args.out!, '.private', 'splits-pairs.jsonl'), pairs.filter((l) => splitIds.has((JSON.parse(l) as { id: string }).id)).join('\n') + '\n');
  const summary: Record<string, unknown> = { ...agr, splits: agr.splits.length, unanswered: agr.unanswered.length };
  if (args.c) {
    const settled = settle(a, b, labelsOf(args.c));
    writeFileSync(join(args.out!, 'labels.jsonl'), [...settled].map(([id, label]) => JSON.stringify({ id, label })).join('\n') + '\n');
    summary.settled = [...settled.values()].filter(Boolean).length;
  }
  writeFileSync(join(args.out!, 'agreement.json'), JSON.stringify(summary, null, 1) + '\n');
  console.log(JSON.stringify(summary, null, 1));
}
