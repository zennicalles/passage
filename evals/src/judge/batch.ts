/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Runs the support judge over a set of pairs through Anthropic's Message Batches API (half price), then scores it.
// The key is read from the environment only (ANTHROPIC_API_KEY); nothing here prints or saves it.
//   node --env-file=<.env> src/judge/batch.ts submit  --pairs <pairs.jsonl> --model <id> --max-usd <n> --out <dir>
//   node --env-file=<.env> src/judge/batch.ts collect --out <dir> [--key <key.jsonl>]
// submit refuses to send when the batch's worst case is above --max-usd. collect waits for the batch, records each
// request's real cost from its usage, appends one line per paid call to evals/runs/spend.jsonl, and scores the
// verdicts against the key when one is given.
import Anthropic from '@anthropic-ai/sdk';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KeyEntry } from '../planted/build.ts';
import { instrumentOf, JUDGE_SCHEMA, judgePrompt, parseVerdict, promptHashFor, quoteFound, systemFor, type JudgeInput } from './judge.ts';
import { scorePlanted } from './score.ts';

/** Batch prices, dollars per token: half the list prices read from Anthropic's pricing page on 12 Dec 2026. */
export const BATCH_PRICE: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.05e-6, output: 0.25e-6 },
  'claude-sonnet-5-5': { input: 1e-6, output: 5e-6 },
  'claude-opus-5-5': { input: 2e-6, output: 10e-6 },
  'claude-fable-5-2': { input: 4e-6, output: 20e-6 },
};
/** Defaults: the judge's settings. Readers pass a higher --effort and --max-tokens (thinking counts inside max_tokens). */
export const MAX_TOKENS = 1000;
export const EFFORT = 'low';
type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
/** An upper bound on tokens for a text: no tokenizer produces fewer than 1.8 characters per token on this text. */
const tokensAtMost = (chars: number) => Math.ceil(chars / 1.8) + 50;

export function worstCaseUsd(model: string, inputs: JudgeInput[], maxTokens = MAX_TOKENS): number {
  const p = BATCH_PRICE[model];
  if (!p) throw new Error(`no price for ${model}`);
  return inputs.reduce((sum, i) => sum + tokensAtMost(systemFor(i).length + judgePrompt(i).length) * p.input + maxTokens * p.output, 0);
}

export function costUsd(model: string, usage: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }): number {
  const p = BATCH_PRICE[model]!;
  const input = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  return input * p.input + usage.output_tokens * p.output;
}

const readJsonl = <T>(file: string): T[] => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as T);
const SPEND_LOG = fileURLToPath(new URL('../../runs/spend.jsonl', import.meta.url));

async function submit(args: Record<string, string>) {
  const inputs = readJsonl<JudgeInput>(args.pairs!);
  const model = args.model!;
  const maxTokens = Number(args['max-tokens'] ?? MAX_TOKENS);
  const effort = (args.effort ?? EFFORT) as Effort;
  const worst = worstCaseUsd(model, inputs, maxTokens);
  const limit = Number(args['max-usd']);
  console.log(`${inputs.length} requests to ${model}, worst case $${worst.toFixed(3)} (limit $${limit})`);
  if (!(worst <= limit)) throw new Error('worst case is above the limit: not sent');
  mkdirSync(args.out!, { recursive: true });
  if (existsSync(join(args.out!, 'batch.json'))) throw new Error(`${args.out} already has a batch`);
  // Pairs from outside evals (the research pipeline's sentences carry publishers' full text) are copied into the run's private,
  // git-ignored folder, so the run never records a path outside the repo and the text never reaches git.
  const inEvals = !args.pairs!.includes('..') && !/^([A-Za-z]:|\/)/.test(args.pairs!);
  let pairsRef = args.pairs!.replace(/\\/g, '/');
  if (!inEvals) {
    mkdirSync(join(args.out!, '.private'), { recursive: true });
    copyFileSync(args.pairs!, join(args.out!, '.private', 'pairs.jsonl'));
    pairsRef = 'run:.private/pairs.jsonl';
  }
  const instruments = [...new Set(inputs.map(instrumentOf))];
  if (instruments.length !== 1) throw new Error('one batch, one instrument: these pairs mix passages-only and with-sources');
  const client = new Anthropic();
  const batch = await client.messages.batches.create({
    requests: inputs.map((i) => ({
      custom_id: i.id,
      params: {
        model, max_tokens: maxTokens, system: systemFor(i),
        messages: [{ role: 'user' as const, content: judgePrompt(i) }],
        output_config: { effort, format: { type: 'json_schema' as const, schema: JUDGE_SCHEMA } },
      },
    })),
  });
  writeFileSync(join(args.out!, 'batch.json'), JSON.stringify({
    batchId: batch.id, model, effort, maxTokens, promptHash: promptHashFor(inputs[0]!), instrument: instruments[0],
    pairs: pairsRef, requests: inputs.length,
    worstCaseUsd: worst, submittedAt: new Date().toISOString(),
  }, null, 1) + '\n');
  console.log(`submitted ${batch.id}`);
}

async function collect(args: Record<string, string>) {
  const meta = JSON.parse(readFileSync(join(args.out!, 'batch.json'), 'utf8'));
  const client = new Anthropic();
  for (;;) {
    const b = await client.messages.batches.retrieve(meta.batchId);
    if (b.processing_status === 'ended') break;
    console.log(`${meta.model}: ${b.request_counts.processing} still processing`);
    await new Promise((r) => setTimeout(r, 30_000));
  }
  const pairsFile = String(meta.pairs).startsWith('run:') ? join(args.out!, String(meta.pairs).slice(4)) : join(fileURLToPath(new URL('../../', import.meta.url)), meta.pairs);
  const inputs = new Map(readJsonl<JudgeInput>(pairsFile).map((i) => [i.id, i]));
  const rows: Record<string, unknown>[] = [];
  let total = 0;
  for await (const r of await client.messages.batches.results(meta.batchId)) {
    if (r.result.type !== 'succeeded') {
      rows.push({ id: r.custom_id, error: r.result.type });
      continue;
    }
    const m = r.result.message;
    const cost = costUsd(meta.model, m.usage);
    total += cost;
    appendFileSync(SPEND_LOG, JSON.stringify({ at: new Date().toISOString(), what: `judge ${args.out!.replace(/\\/g, '/').split('/').pop()}`, model: m.model, id: r.custom_id, inputTokens: m.usage.input_tokens, outputTokens: m.usage.output_tokens, costUsd: cost }) + '\n');
    const text = m.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('');
    const verdict = m.stop_reason === 'refusal' ? null : parseVerdict(text);
    const input = inputs.get(r.custom_id)!;
    rows.push({ id: r.custom_id, stopReason: m.stop_reason, verdict, quoteFound: verdict ? quoteFound(verdict, input) : null, usage: { input: m.usage.input_tokens, output: m.usage.output_tokens }, costUsd: cost });
  }
  rows.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  writeFileSync(join(args.out!, 'verdicts.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const summary: Record<string, unknown> = { model: meta.model, requests: rows.length, answered: rows.filter((r) => r.verdict).length, costUsd: total };
  if (args.key) {
    const key = readJsonl<KeyEntry>(args.key);
    const verdicts = new Map(rows.map((r) => [String(r.id), r.verdict ? { ...(r.verdict as object), quoteFound: r.quoteFound } : null] as const));
    summary.score = scorePlanted(key, verdicts as never);
  }
  writeFileSync(join(args.out!, 'summary.json'), JSON.stringify(summary, null, 1) + '\n');
  console.log(JSON.stringify(summary, null, 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  const args: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) args[rest[i]!.replace(/^--/, '')] = rest[i + 1]!;
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set (pass --env-file)');
  await (cmd === 'submit' ? submit(args) : cmd === 'collect' ? collect(args) : Promise.reject(new Error(`unknown command ${cmd}`)));
}
