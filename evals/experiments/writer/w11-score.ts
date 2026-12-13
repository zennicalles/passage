/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
// Scores the W11 runs (docs/experiments/writer.md, "W11") by code: per report, the design count (design-check.ts) with each counted
// sentence, re-asks, a first answer cut off at its token limit, number flags in neither foundIn nor name, and the
// headline-and-answer length in characters; then totals per arm for the six tuning questions and the four replays.
//   node --conditions=source evals/experiments/writer/w11-score.ts [runs dir]
import { readFileSync } from 'node:fs';
import { designCount } from './design-check.ts';
const W = (process.argv[2] ?? 'evals/experiments/writer/runs/w11').replace(/\\/g, '/').replace(/\/?$/, '/');
const load = (d: string) => ({ r: JSON.parse(readFileSync(W + d + '/result.json', 'utf8')), m: JSON.parse(readFileSync(W + d + '/model-calls.json', 'utf8')) });
const row = (d: string) => {
  const { r, m } = load(d);
  const c = designCount(r.sources, r.sentences);
  const nnf = r.report.numbersNotFound ?? [];
  const neither = nnf.filter((n: any) => !n.name && !n.foundIn).length;
  const first = m[0]; const out = first.usage?.outputTokens ?? first.usage?.output_tokens;
  const cut = out != null && out >= first.maxOutputTokens - 5;
  const s0 = r.sentences.filter((x: any) => x.section === 0);
  return { d, count: c.besideRandomised, rand: c.randomised, obs: c.observational, reask: m.length > 1 ? 1 : 0, cut: cut ? 1 : 0, neither, ansChars: s0.reduce((a: number, x: any) => a + x.text.length, 0), counted: c.counted };
};
const qs = ['Q1', 'Q2', 'Q4', 'Q5', 'Q7', 'Q9'];
for (const arm of ['A', 'B']) {
  const rows = [...qs.map((q) => row(`${q}-A-r1-w11-${arm}`)), ...[1, 2, 3, 4].map((i) => row(`dexa-w11-dexa-${arm}-r${i}`))];
  for (const x of rows) {
    console.log(arm, x.d, `count ${x.count} (rand ${x.rand}, obs ${x.obs}) reask ${x.reask} cut ${x.cut} neither ${x.neither} answerChars ${x.ansChars}`);
    for (const k of x.counted) console.log('     counted:', k.passages.map((p) => `${p.id}("${p.word}")`).join(','), '|', k.text.slice(0, 230));
  }
  const t = rows.slice(0, 6), dx = rows.slice(6);
  const sum = (a: any[], f: string) => a.reduce((s, x) => s + x[f], 0);
  console.log(`${arm} TOTALS tuning: count ${sum(t, 'count')} reask ${sum(t, 'reask')} cut ${sum(t, 'cut')} neither ${sum(t, 'neither')} | dexa: count ${sum(dx, 'count')} reask ${sum(dx, 'reask')} neither ${sum(dx, 'neither')}\n`);
}
