/* eslint-disable no-console -- a command-line script: it prints counts only */
// The blind readers' labels on the "where the studies differ, and their stated limits" sentences of a writer
// comparison's new-shape reports, joined by the comparison's own opaque ids. Counts only.
//   node --conditions=source src/writer/limits-tally.ts --reports <dir of <Q>-A-r1-*/result.json> --run <evals run>
//        --labels <labels.jsonl> [--verdicts <verdicts.jsonl> ...] --out <file.json>
// "Stated more widely" is the E11 rule (WIDER in e11.ts, fixed before its readers ran) applied to a 'partly' label's
// reason; it counts fewer than a hand read would, so it is a floor.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WIDER } from './e11.ts';

type Result = { headings?: string[]; sources: { passages: { id: string }[] }[]; sentences: { section: number; passageIds: string[] }[] };
const jsonl = <T>(f: string) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const [reports, run, labelsFile, out] = [flag('--reports'), flag('--run'), flag('--labels'), flag('--out')];
  if (!reports || !run || !labelsFile || !out) throw new Error('--reports <dir> --run <evals run> --labels <file> --out <file>');
  const plan = JSON.parse(readFileSync(join(run, 'plan.json'), 'utf8')) as { seed: string; instrument?: string };
  const prefix = plan.instrument === 'sources' ? 'sources|' : '';
  const id = (s: string) => 'w-' + createHash('sha256').update(`${plan.seed}|${s}`).digest('hex').slice(0, 10);
  const labels = new Map(jsonl<{ id: string; label: string | null }>(labelsFile).map((l) => [l.id, l.label]));
  const reasons = new Map<string, string>();
  for (const f of process.argv.flatMap((a, i) => (process.argv[i - 1] === '--verdicts' ? [a] : []))) {
    for (const v of jsonl<{ id: string; verdict?: { reason: string } }>(f)) if (v.verdict && !reasons.has(v.id)) reasons.set(v.id, v.verdict.reason);
  }
  const c = { sentences: 0, supported: 0, partly: 0, not: 0, unanswered: 0, statedMoreWidely: 0 };
  for (const d of readdirSync(reports).filter((x) => /^Q\d+-A-r\d+/.test(x) && existsSync(join(reports, x, 'result.json'))).sort()) {
    const q = /^(Q\d+-A-r\d+)/.exec(d)![1]!;
    const r = JSON.parse(readFileSync(join(reports, d, 'result.json'), 'utf8')) as Result;
    const held = new Set(r.sources.flatMap((s) => s.passages.map((p) => p.id)));
    r.sentences.forEach((s, i) => {
      if (!/differ|limit/i.test(r.headings?.[s.section] ?? '') || !s.passageIds.some((p) => held.has(p))) return;
      const key = id(`${prefix}new|${q}|${i}`), label = labels.get(key);
      c.sentences++;
      if (label === 'supported') c.supported++;
      else if (label === 'partly') { c.partly++; if (WIDER.test(reasons.get(key) ?? '')) c.statedMoreWidely++; }
      else if (label === 'not') c.not++;
      else c.unanswered++;
    });
  }
  writeFileSync(out, JSON.stringify(c, null, 1) + '\n');
  console.log(JSON.stringify(c));
}
