/* eslint-disable no-console -- a command-line script: its printed lines are counts and shares, never report text */
// Old report shape against new, on the same saved evidence, scored blind. The rules, fixed before any run:
// 1. Support: every written sentence (a fact in a table cell is a sentence too) is a judge pair with the passages it
//    cites. Pair ids are opaque and shuffled, and the arm is kept in a private key, so neither the judge nor the readers
//    can tell old from new. The judge votes three times (majority.ts: third vote only on splits); two blind readers
//    label the same pairs (agree.ts, a third on splits). Each arm's supported share is counted per question, then paired.
// 2. Shape: for each question one reader sees both reports, labelled only A and B, and says which better answers the
//    question for a scientist (rubric in PREFER_SYSTEM). Every question is asked twice with the order swapped; a
//    win counts only when both orders pick the same report, otherwise it is a tie (that cancels a reader's
//    preference for the first or second position).
// Paired comparisons treat a question's repeats (files <qid>-A-r1, <qid>-A-r2) as one unit, pooling their sentences.
// 3. Cost and time per arm come from the writer's own records, passed in beside each result.
//   node src/writer/compare.ts build  --old <dir> --new <dir> --out <dir>     dirs hold <qid>.json: a PipelineResult, or
//                                                                            { result, question?, costUsd?, secs? }
//   node --env-file=<.env> src/writer/compare.ts prefer submit --out <dir> --max-usd <n> [--model claude-fable-5-2]
//   node --env-file=<.env> src/writer/compare.ts prefer collect --out <dir>
//   node src/writer/compare.ts sample --out <dir> --per-arm <n>              readers' pairs: a seeded sample per arm
//   node src/writer/compare.ts tally --out <dir> --judge <majority dir> [--readers <agree dir>]
// Everything holding report or publisher text stays in <out>/.private (git-ignored); the committed files hold counts.
import Anthropic from '@anthropic-ai/sdk';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PipelineResult } from '@research-service/shared';
import { markdownUrl } from '@research-service/research';
import type { Instrument, JudgeInput } from '../judge/judge.ts';
import { BATCH_PRICE, costUsd } from '../judge/batch.ts';
import { seededRng } from '../planted/mutate.ts';
import { mean, pairedCompare } from '../stats.ts';

export type Arm = 'old' | 'new';
type Entry = { result: PipelineResult; question?: string; costUsd?: number; secs?: number };
type KeyRow = { id: string; arm: Arm; question: string };

const SEED = 'writer-shape-2026-12-13';
/** Repeats of one question ("Q3-A-r1", "Q3-A-r2") are one unit when pairing: they are not independent. */
export const questionOf = (file: string) => file.replace(/-[A-Z]-r\d+$/, '');
const opaque = (s: string) => `w-${createHash('sha256').update(`${SEED}|${s}`).digest('hex').slice(0, 10)}`;

/** One judge pair per sentence that cites at least one passage; the cited passages' text, as the writer had it. */
export function pairsOf(result: PipelineResult, arm: Arm, question: string, instrument: Instrument = 'passages'): { pair: JudgeInput; key: KeyRow }[] {
  const passages = new Map(result.sources.flatMap((s) => s.passages).map((p) => [p.id, p.text]));
  const lines = instrument === 'sources' ? sourceLines(result) : undefined;
  return result.sentences.flatMap((s, i) => {
    const cited = s.passageIds.filter((id) => passages.has(id));
    if (!cited.length) return [];
    // Ids differ by instrument, so labels from one can never be joined to pairs of the other.
    const id = opaque(`${instrument === 'sources' ? 'sources|' : ''}${arm}|${question}|${i}`);
    return [{ pair: { id, sentence: s.text, passages: cited.map((p) => ({ id: p, ...(lines ? { source: lines.get(p) ?? '' } : {}), text: passages.get(p)! })) }, key: { id, arm, question } }];
  });
}

/** Passage id -> its source's line on the report's own "## Sources" list ("Title. Venue, year."), as the page shows it. */
export function sourceLines(result: PipelineResult): Map<string, string> {
  const md = result.report.markdown;
  const list = md.slice(md.lastIndexOf('## Sources'));
  const byUrl = new Map<string, string>();
  for (const m of list.matchAll(/^\d+\. \[((?:\\.|[^\]\\])*)\]\((\S+)\)\.\s*(.*)$/gm)) {
    byUrl.set(m[2]!, `${m[1]!.replace(/\\(.)/g, '$1')}. ${m[3]!}`.trim());
  }
  const out = new Map<string, string>();
  for (const s of result.sources) {
    const line = byUrl.get(markdownUrl(s.url));
    if (line) for (const p of s.passages) out.set(p.id, line);
  }
  return out;
}

export function shuffled<T>(xs: T[], seed: string): T[] {
  const rng = seededRng(seed);
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export const PREFER_SYSTEM = `A scientist asked the question below. You are shown two reports answering it, A and B, written from the same evidence.
Say which report serves that scientist better. Judge only what is on the page, never what you know about the topic:
- it states the answer first, plainly, with the figures that carry it;
- the studies that matter are easy to find and compare, each with its design, population and main result;
- it says what the evidence does not establish, and why sources disagree, without padding;
- every fact is tied to a cited source;
- it is concise: a longer report is not better for being longer.
Answer "tie" only if neither is better on balance.`;
export const PREFER_SCHEMA = {
  type: 'object',
  properties: { choice: { type: 'string', enum: ['A', 'B', 'tie'] }, reason: { type: 'string' } },
  required: ['choice', 'reason'],
  additionalProperties: false,
} as const;
export const PREFER_HASH = createHash('sha256').update(PREFER_SYSTEM).digest('hex').slice(0, 16);

/** A win needs both orders to pick the same arm; anything else is a tie. */
export function settle(first: { a: Arm; choice: string } | undefined, second: { a: Arm; choice: string } | undefined): Arm | 'tie' | null {
  if (!first || !second) return null;
  const armOf = (x: { a: Arm; choice: string }): Arm | 'tie' => (x.choice === 'tie' ? 'tie' : x.choice === 'A' ? x.a : x.a === 'old' ? 'new' : 'old');
  const [p, q] = [armOf(first), armOf(second)];
  return p === q ? p : 'tie';
}

const readJsonl = <T>(file: string): T[] => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);
const readEntry = (file: string): Entry => {
  const x = JSON.parse(readFileSync(file, 'utf8')) as Entry | PipelineResult;
  return 'result' in x ? x : { result: x };
};

export function build(args: Record<string, string>) {
  const out = args.out!;
  const ids = (d: string) => readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
  const questions = ids(args.old!);
  const instrument: Instrument = args.instrument === 'sources' ? 'sources' : 'passages';
  if (args.instrument && args.instrument !== instrument) throw new Error('--instrument is passages or sources');
  if (JSON.stringify(questions) !== JSON.stringify(ids(args.new!))) throw new Error('old and new must hold the same questions');
  const rows = questions.flatMap((q) => [
    ...pairsOf(readEntry(join(args.old!, `${q}.json`)).result, 'old', q, instrument),
    ...pairsOf(readEntry(join(args.new!, `${q}.json`)).result, 'new', q, instrument),
  ]);
  mkdirSync(join(out, '.private'), { recursive: true });
  const order = shuffled(rows, `${SEED}|pairs`);
  writeFileSync(join(out, '.private', 'pairs.jsonl'), order.map((r) => JSON.stringify(r.pair)).join('\n') + '\n');
  writeFileSync(join(out, '.private', 'key.jsonl'), rows.map((r) => JSON.stringify(r.key)).join('\n') + '\n');
  // The shape comparison: each question in both orders, which arm is A decided by a seeded coin, then swapped.
  const coin = seededRng(`${SEED}|order`);
  const prefer = questions.flatMap((q) => {
    const md = (arm: Arm) => readEntry(join(args[arm]!, `${q}.json`)).result.report.markdown;
    const question = readEntry(join(args.old!, `${q}.json`)).question ?? q;
    const first: Arm = coin() < 0.5 ? 'old' : 'new';
    const second: Arm = first === 'old' ? 'new' : 'old';
    return [first, second].map((a, n) => ({ id: opaque(`prefer|${q}|${n}`), question: q, a, prompt: JSON.stringify({ question, A: md(a), B: md(a === 'old' ? 'new' : 'old') }) }));
  });
  writeFileSync(join(out, '.private', 'prefer.jsonl'), prefer.map((p) => JSON.stringify(p)).join('\n') + '\n');
  const meta = Object.fromEntries((['old', 'new'] as const).map((arm) => [arm, questions.map((q) => {
    const e = readEntry(join(args[arm]!, `${q}.json`));
    return { question: q, costUsd: e.costUsd ?? null, secs: e.secs ?? null, sentences: e.result.sentences.length, chars: e.result.report.markdown.length };
  })]));
  writeFileSync(join(out, 'plan.json'), JSON.stringify({ seed: SEED, instrument, preferPromptHash: PREFER_HASH, questions, pairs: rows.length, perArm: { old: rows.filter((r) => r.key.arm === 'old').length, new: rows.filter((r) => r.key.arm === 'new').length }, meta }, null, 1) + '\n');
  console.log(`${questions.length} questions, ${rows.length} judge pairs (old ${rows.filter((r) => r.key.arm === 'old').length}, new ${rows.filter((r) => r.key.arm === 'new').length}), ${prefer.length} shape comparisons`);
}

const SPEND_LOG = fileURLToPath(new URL('../../runs/spend.jsonl', import.meta.url));
const PREFER_MAX_TOKENS = 4000;

async function preferSubmit(args: Record<string, string>) {
  const out = args.out!;
  const model = args.model ?? 'claude-fable-5-2';
  const items = readJsonl<{ id: string; prompt: string }>(join(out, '.private', 'prefer.jsonl'));
  const p = BATCH_PRICE[model]!;
  const worst = items.reduce((s, i) => s + (Math.ceil((PREFER_SYSTEM.length + i.prompt.length) / 1.8) + 50) * p.input + PREFER_MAX_TOKENS * p.output, 0);
  console.log(`${items.length} requests to ${model}, worst case $${worst.toFixed(3)} (limit $${args['max-usd']})`);
  if (!(worst <= Number(args['max-usd']))) throw new Error('worst case is above the limit: not sent');
  if (existsSync(join(out, 'prefer-batch.json'))) throw new Error('this run already has a shape batch');
  const batch = await new Anthropic().messages.batches.create({
    requests: items.map((i) => ({
      custom_id: i.id,
      params: {
        model, max_tokens: PREFER_MAX_TOKENS, system: PREFER_SYSTEM,
        messages: [{ role: 'user' as const, content: i.prompt }],
        output_config: { effort: 'medium' as const, format: { type: 'json_schema' as const, schema: PREFER_SCHEMA } },
      },
    })),
  });
  writeFileSync(join(out, 'prefer-batch.json'), JSON.stringify({ batchId: batch.id, model, effort: 'medium', maxTokens: PREFER_MAX_TOKENS, promptHash: PREFER_HASH, requests: items.length, worstCaseUsd: worst, submittedAt: new Date().toISOString() }, null, 1) + '\n');
  console.log(`submitted ${batch.id}`);
}

async function preferCollect(args: Record<string, string>) {
  const out = args.out!;
  const meta = JSON.parse(readFileSync(join(out, 'prefer-batch.json'), 'utf8'));
  const client = new Anthropic();
  for (;;) {
    const b = await client.messages.batches.retrieve(meta.batchId);
    if (b.processing_status === 'ended') break;
    await new Promise((r) => setTimeout(r, 30_000));
  }
  const rows: { id: string; choice: string | null; reason?: string }[] = [];
  let total = 0;
  for await (const r of await client.messages.batches.results(meta.batchId)) {
    if (r.result.type !== 'succeeded') { rows.push({ id: r.custom_id, choice: null }); continue; }
    const m = r.result.message;
    const cost = costUsd(meta.model, m.usage);
    total += cost;
    appendFileSync(SPEND_LOG, JSON.stringify({ at: new Date().toISOString(), what: `shape ${out.replace(/\\/g, '/').split('/').pop()}`, model: m.model, id: r.custom_id, inputTokens: m.usage.input_tokens, outputTokens: m.usage.output_tokens, costUsd: cost }) + '\n');
    const text = m.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('');
    try {
      const v = JSON.parse(text) as { choice: string; reason: string };
      rows.push({ id: r.custom_id, choice: v.choice, reason: v.reason });
    } catch { rows.push({ id: r.custom_id, choice: null }); }
  }
  writeFileSync(join(out, '.private', 'prefer-verdicts.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  console.log(`${rows.filter((r) => r.choice).length} of ${rows.length} answered, $${total.toFixed(3)}`);
}

/** The blind readers' pairs: n per arm drawn by seed before any label exists, shuffled together. */
export function sampleIds(keys: KeyRow[], perArm: number, seed = `${SEED}|readers`): string[] {
  const pick = (arm: Arm) => shuffled(keys.filter((k) => k.arm === arm).map((k) => k.id), `${seed}|${arm}`).slice(0, perArm);
  return shuffled([...pick('old'), ...pick('new')], seed);
}

function sample(args: Record<string, string>) {
  const out = args.out!;
  const keys = readJsonl<KeyRow>(join(out, '.private', 'key.jsonl'));
  const ids = new Set(sampleIds(keys, Number(args['per-arm'])));
  const pairs = readJsonl<JudgeInput>(join(out, '.private', 'pairs.jsonl')).filter((p) => ids.has(p.id));
  writeFileSync(join(out, '.private', 'reader-pairs.jsonl'), pairs.map((p) => JSON.stringify(p)).join('\n') + '\n');
  writeFileSync(join(out, 'reader-sample.json'), JSON.stringify({ perArm: Number(args['per-arm']), seed: `${SEED}|readers`, n: pairs.length }, null, 1) + '\n');
  console.log(`${pairs.length} reader pairs`);
}

export function tally(args: Record<string, string>) {
  const out = args.out!;
  const key = new Map(readJsonl<KeyRow>(join(out, '.private', 'key.jsonl')).map((k) => [k.id, k]));
  const plan = JSON.parse(readFileSync(join(out, 'plan.json'), 'utf8')) as { questions: string[]; meta: Record<Arm, { question: string; costUsd: number | null; secs: number | null; sentences: number; chars: number }[]> };
  const share = (labelsFile: string) => {
    const labels = readJsonl<{ id: string; label: string | null }>(labelsFile);
    const per: Record<Arm, Map<string, { supported: number; n: number }>> = { old: new Map(), new: new Map() };
    for (const l of labels) {
      const k = key.get(l.id);
      if (!k || l.label === null) continue;
      const m = per[k.arm].get(questionOf(k.question)) ?? { supported: 0, n: 0 };
      m.n++;
      if (l.label === 'supported') m.supported++;
      per[k.arm].set(questionOf(k.question), m);
    }
    const pooled = (arm: Arm) => { const xs = [...per[arm].values()]; const s = xs.reduce((a, x) => a + x.supported, 0), n = xs.reduce((a, x) => a + x.n, 0); return { supported: s, n, share: n ? s / n : null }; };
    const both = [...new Set(plan.questions.map(questionOf))].filter((q) => per.old.get(q)?.n && per.new.get(q)?.n);
    const ratio = (arm: Arm, q: string) => per[arm].get(q)!.supported / per[arm].get(q)!.n;
    const paired = both.length >= 2 ? pairedCompare(both.map((q) => ratio('old', q)), both.map((q) => ratio('new', q))) : null;
    return { old: pooled('old'), new: pooled('new'), pairedByQuestion: paired && { n: paired.n, diffNewMinusOld: paired.diff, range: paired.range, verdict: paired.verdict } };
  };
  const result: Record<string, unknown> = { judge: share(join(args.judge!, 'labels.jsonl')) };
  if (args.readers) result.readers = share(join(args.readers, 'labels.jsonl'));
  const verdictsFile = join(out, '.private', 'prefer-verdicts.jsonl');
  if (existsSync(verdictsFile)) {
    const prefer = readJsonl<{ id: string; question: string; a: Arm }>(join(out, '.private', 'prefer.jsonl'));
    const votes = new Map(readJsonl<{ id: string; choice: string | null }>(verdictsFile).map((v) => [v.id, v.choice]));
    const settled = plan.questions.map((q) => {
      const [f, s] = prefer.filter((p) => p.question === q).map((p) => (votes.get(p.id) ? { a: p.a, choice: votes.get(p.id)! } : undefined));
      return settle(f, s);
    });
    result.shape = { new: settled.filter((x) => x === 'new').length, old: settled.filter((x) => x === 'old').length, tie: settled.filter((x) => x === 'tie').length, unanswered: settled.filter((x) => x === null).length };
  }
  const cost = (arm: Arm) => { const xs = plan.meta[arm].map((m) => m.costUsd).filter((x): x is number => x !== null); return xs.length ? mean(xs) : null; };
  const secs = (arm: Arm) => { const xs = plan.meta[arm].map((m) => m.secs).filter((x): x is number => x !== null); return xs.length ? mean(xs) : null; };
  result.perArm = Object.fromEntries((['old', 'new'] as const).map((arm) => [arm, { meanCostUsd: cost(arm), meanSecs: secs(arm), meanChars: mean(plan.meta[arm].map((m) => m.chars)), sentences: plan.meta[arm].reduce((a, m) => a + m.sentences, 0) }]));
  writeFileSync(join(out, 'tally.json'), JSON.stringify(result, null, 1) + '\n');
  console.log(JSON.stringify(result));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, sub] = process.argv.slice(2);
  const args: Record<string, string> = {};
  for (let i = 2; i < process.argv.length; i++) if (process.argv[i]!.startsWith('--')) args[process.argv[i]!.slice(2)] = process.argv[i + 1]!;
  if (!args.out) throw new Error('--out is required');
  if (cmd === 'build') build(args);
  else if (cmd === 'prefer' && sub === 'submit') await preferSubmit(args);
  else if (cmd === 'prefer' && sub === 'collect') await preferCollect(args);
  else if (cmd === 'sample') sample(args);
  else if (cmd === 'tally') tally(args);
  else throw new Error('commands: build | prefer submit | prefer collect | tally');
}
