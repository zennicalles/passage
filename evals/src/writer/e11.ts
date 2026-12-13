/* eslint-disable no-console -- a command-line script: its printed lines are counts, never report text */
// E11: does a stronger writer model, or more thinking, write the reasoning sections more carefully? Blind readers
// (sources instrument) read only the headline and answer sentences and the "where the studies differ, and their stated
// limits" section, for each arm on three tuning questions. The rules, fixed before any reader ran:
// 1. Sentences read: section 0 paragraphs 0 and 1 (headline, answer), and the section headed /differ|limit/.
// 2. "Stated more widely": a 'partly' label whose reason matches WIDER below (a claim that holds only for a narrower
//    group, arm, model, subgroup, dose or condition than the sentence states). Reported beside 'partly' per section.
// 3. Ids are opaque and shuffled across arms; the arm lives in a private key. The writer receives tallies only.
//   node --conditions=source src/writer/e11.ts pairs --arm A=<dir> --arm B=<dir> --arm C=<dir> --questions Q2,Q5,Q9 --out <dir>
//   node --conditions=source src/writer/e11.ts tally --out <dir> --labels <labels.jsonl> --verdicts <verdicts.jsonl> [...]
// <dir> holds <Qid>-A-r1-<label>/result.json (a writer replay's layout).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PipelineResult } from '@research-service/shared';
import type { JudgeInput } from '../judge/judge.ts';
import { seededRng } from '../planted/mutate.ts';
import { sourceLines } from './compare.ts';
import { countDir } from './key-study-cells.ts';
import { countFlags } from './number-flags.ts';

// --seed and --cells reuse this for another round (W7: key-studies cells only); E11 ran with the defaults.
const seedAt = process.argv.indexOf('--seed');
// --rule-test: the evidence-weighting rule's test (13 Dec), with its own selection rule and seed, fixed before any report.
const RULE_TEST = process.argv.includes('--rule-test');
const SEED = seedAt > 0 ? process.argv[seedAt + 1]! : RULE_TEST ? 'rule-test-2026-12-13' : 'e11-2026-12-13';
const CELLS = process.argv.includes('--cells');
/** Rule 2: a reader's reason saying the claim holds only for something narrower than the sentence states. */
export const WIDER = /\b(only (to|for|in|at|on|among|with)|applies only|specifically|narrower|subgroup|sub-group|subset|limited to|restricted to|not (a )?general|not (all|every|overall)|rather than (all|overall|the whole)|for unseen|in one (arm|group|trial|dose|model))\b/i;

type Part = 'headline' | 'answer' | 'limits' | 'cells';
/**
 * The rule test's sentences: the headline (section 0, paragraph 0), the answer (section 0, every later paragraph), and
 * every sentence under the heading that starts "Where the studies differ", subsections included. Nothing else.
 */
export function rulePartOf(headings: string[] | undefined, s: { section: number; paragraph?: number }): Part | null {
  if (s.section === 0) return s.paragraph === 0 ? 'headline' : 'answer';
  return (headings?.[s.section] ?? '').trim().startsWith('Where the studies differ') ? 'limits' : null;
}

export function partOf(result: PipelineResult & { headings?: string[] }, s: { section: number; paragraph?: number }): Part | null {
  if (RULE_TEST) return rulePartOf(result.headings, s);
  if (CELLS) return /^key studies$/i.test((result.headings?.[s.section] ?? '').trim()) ? 'cells' : null;
  if (s.section === 0) return s.paragraph === 0 ? 'headline' : s.paragraph === 1 ? 'answer' : null;
  const h = result.headings?.[s.section] ?? '';
  return /differ|limit/i.test(h) ? 'limits' : null;
}

const opaque = (s: string) => 'e-' + createHash('sha256').update(`${SEED}|${s}`).digest('hex').slice(0, 10);
const jsonl = <T>(f: string) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cmd = process.argv[2];
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const out = flag('--out');
  if (!out) throw new Error('usage: pairs|tally ... --out <dir>');
  if (cmd === 'pairs') {
    const arms = process.argv.flatMap((a, i) => (process.argv[i - 1] === '--arm' ? [a.split('=') as [string, string]] : []));
    const qs = (flag('--questions') ?? '').split(',').filter(Boolean);
    const rows: { pair: JudgeInput; key: { id: string; arm: string; question: string; part: Part } }[] = [];
    for (const [arm, dir] of arms) for (const q of qs) {
      const sub = readdirSync(dir).find((d) => d.startsWith(`${q}-A-r1`) && existsSync(join(dir, d, 'result.json')));
      if (!sub) throw new Error(`arm ${arm} has no report for ${q}`);
      const result = JSON.parse(readFileSync(join(dir, sub, 'result.json'), 'utf8')) as PipelineResult & { headings?: string[] };
      const passages = new Map(result.sources.flatMap((s) => s.passages).map((p) => [p.id, p.text]));
      const lines = sourceLines(result);
      result.sentences.forEach((s, i) => {
        const part = partOf(result, s as { section: number; paragraph?: number });
        const cited = s.passageIds.filter((id) => passages.has(id));
        if (!part || !cited.length) return;
        const id = opaque(`${arm}|${q}|${i}`);
        rows.push({ pair: { id, sentence: s.text, passages: cited.map((p) => ({ id: p, source: lines.get(p) ?? '', text: passages.get(p)! })) }, key: { id, arm, question: q, part } });
      });
    }
    const rng = seededRng(SEED);
    for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [rows[i], rows[j]] = [rows[j]!, rows[i]!]; }
    mkdirSync(join(out, '.private'), { recursive: true });
    const w = (f: string, xs: unknown[]) => writeFileSync(join(out, '.private', f), xs.map((x) => JSON.stringify(x)).join('\n') + '\n');
    w('pairs.jsonl', rows.map((r) => r.pair)); w('key.jsonl', rows.map((r) => r.key));
    w('second-pairs.jsonl', rows.slice(0, Math.round(rows.length * 0.3)).map((r) => r.pair));
    writeFileSync(join(out, 'plan.json'), JSON.stringify({ seed: SEED, parts: RULE_TEST ? 'headline (s0 p0), answer (s0 p1+), "Where the studies differ" section' : CELLS ? 'key-studies cells' : 'headline, answer, differ/limits', instrument: 'sources', arms: arms.map(([a]) => a), questions: qs, pairs: rows.length, wider: WIDER.source }, null, 1) + '\n');
    console.log(`${rows.length} sentences (${arms.map(([a]) => `${a} ${rows.filter((r) => r.key.arm === a).length}`).join(', ')})`);
  } else if (cmd === 'code') {
    // Per arm, every question it has, no reader: cost, seconds, re-asks and cut-offs from model-calls.json; key-study
    // cells by source kind; number flags by kind.
    const arms = process.argv.flatMap((a, i) => (process.argv[i - 1] === '--arm' ? [a.split('=') as [string, string]] : []));
    const code = Object.fromEntries(arms.map(([arm, dir]) => {
      const runs = readdirSync(dir).filter((d) => /^Q\d+-A-r\d+/.test(d) && existsSync(join(dir, d, 'model-calls.json'))).sort();
      const per = runs.map((d) => {
        const calls = JSON.parse(readFileSync(join(dir, d, 'model-calls.json'), 'utf8')) as { costUsd?: number; ms?: number; error?: string }[];
        const done = existsSync(join(dir, d, 'result.json'));
        return { q: d.replace(/^(Q\d+)-.*$/, '$1'), calls: calls.length, costUsd: calls.reduce((n, c) => n + (c.costUsd ?? 0), 0), secs: calls.reduce((n, c) => n + (c.ms ?? 0), 0) / 1000,
          cutOffs: calls.filter((c) => /truncat|max_tokens|cut/i.test(c.error ?? '')).length,
          firstCutOff: /truncat|max_tokens|cut/i.test(calls[0]?.error ?? ''), completed: done };
      });
      const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
      return [arm, { reports: per.length, completed: per.filter((x) => x.completed).length, reAsked: per.filter((x) => x.calls > 1).length, cutOffs: per.reduce((n, x) => n + x.cutOffs, 0), firstCutOffs: per.filter((x) => x.firstCutOff).length,
        meanCostUsd: mean(per.map((x) => x.costUsd)), maxCostUsd: Math.max(...per.map((x) => x.costUsd)), meanSecs: mean(per.map((x) => x.secs)), maxSecs: Math.max(...per.map((x) => x.secs)),
        keyStudyCells: countDir(dir).total, numberFlags: (({ perQuestion: _p, ...rest }) => rest)(countFlags(dir)), questions: per.map((x) => x.q) }];
    }));
    writeFileSync(join(out, 'code.json'), JSON.stringify(code, null, 1) + '\n');
    for (const [arm, c] of Object.entries(code)) console.log(arm, JSON.stringify(c));
  } else if (cmd === 'tally') {
    const labels = new Map(jsonl<{ id: string; label: string | null }>(flag('--labels')!).map((l) => [l.id, l.label]));
    const reasons = new Map<string, string>();
    for (const f of process.argv.flatMap((a, i) => (process.argv[i - 1] === '--verdicts' ? [a] : []))) {
      for (const v of jsonl<{ id: string; verdict?: { label: string; reason: string } }>(f)) if (v.verdict && !reasons.has(v.id)) reasons.set(v.id, v.verdict.reason);
    }
    const key = jsonl<{ id: string; arm: string; question: string; part: Part }>(join(out, '.private', 'key.jsonl'));
    const cell = (rows: typeof key) => {
      const ls = rows.map((r) => ({ l: labels.get(r.id), wider: labels.get(r.id) === 'partly' && WIDER.test(reasons.get(r.id) ?? '') }));
      const a = ls.filter((x) => x.l);
      return { n: a.length, supported: a.filter((x) => x.l === 'supported').length, partly: a.filter((x) => x.l === 'partly').length, not: a.filter((x) => x.l === 'not').length, statedMoreWidely: ls.filter((x) => x.wider).length, unanswered: ls.length - a.length };
    };
    const arms = [...new Set(key.map((k) => k.arm))].sort();
    const tally = Object.fromEntries(arms.map((arm) => {
      const mine = key.filter((k) => k.arm === arm);
      return [arm, { all: cell(mine), headlineAndAnswer: cell(mine.filter((k) => k.part !== 'limits')), limits: cell(mine.filter((k) => k.part === 'limits')),
        perQuestion: Object.fromEntries([...new Set(mine.map((k) => k.question))].sort().map((q) => [q, cell(mine.filter((k) => k.question === q))])) }];
    }));
    writeFileSync(join(out, 'tally.json'), JSON.stringify(tally, null, 1) + '\n');
    for (const arm of arms) { const t = tally[arm]!; console.log(`${arm}: all ${t.all.supported}/${t.all.n} (partly ${t.all.partly}, wider ${t.all.statedMoreWidely}, not ${t.all.not}); headline+answer ${t.headlineAndAnswer.supported}/${t.headlineAndAnswer.n}; limits ${t.limits.supported}/${t.limits.n} (wider ${t.limits.statedMoreWidely})`); }
  } else throw new Error('pairs | tally');
}
