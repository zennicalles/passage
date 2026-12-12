/* eslint-disable no-console -- a command-line script: its printed lines are question ids, outcomes and costs */
// Writes reports on evidence an arms run already gathered, at no Valyu cost: each question's saved retrieval ledger
// (arms-run.ts, <run>/.private/ledgers/<qid>.<arm>.r<n>.json) is replayed step for step, and only the writer runs live,
// with the writer as it is at the current commit. A Valyu client that refuses every call proves nothing was searched.
//   node --conditions=source --env-file=<.env> src/run/replay-writer.ts --run <run dir> [--arm on] [--repeat 1] --out <dir> --max-usd <n>
// Writes <out>/<qid>.json as { result, question, costUsd, secs } (the form src/writer/compare.ts reads). <out> must be
// inside a .private folder: reports quote publishers' text, and held-out outputs are seen by nobody else.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAnthropicClient } from '@research-service/providers';
import type { MemoryLedger } from '@research-service/providers/testing';
import { runPipelineInMemory } from '@research-service/research/evals';
import type { TaskOptions, ValyuClient } from '@research-service/shared';
import { loadQuestions } from '../questions/load.ts';
import { runCommit } from './guard.ts';

/** A Valyu client that never searches: a replay that reaches it is missing a saved step, and stops. */
export const noValyu: ValyuClient = {
  worstCaseUsd: () => 0.05,
  search: async (query) => { throw new Error(`replay reached a live search ("${query.slice(0, 60)}"): the saved ledger is incomplete`); },
};

/** The saved ledger's steps, enough for runPipelineInMemory's replayAllFrom. */
export function ledgerFrom(file: string): MemoryLedger {
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { ledger: { steps: [string, unknown][] } };
  return { steps: new Map(saved.ledger.steps) } as unknown as MemoryLedger;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const run = flag('--run'), out = flag('--out'), arm = flag('--arm') ?? 'on', repeat = flag('--repeat') ?? '1';
  const maxUsd = Number(flag('--max-usd'));
  if (!run || !out || !(maxUsd > 0)) throw new Error('usage: --run <run dir> --out <dir inside a .private folder> --max-usd <n> [--arm on] [--repeat 1]');
  if (!resolve(out).replace(/\\/g, '/').includes('/.private/')) throw new Error('--out must be inside a .private folder');
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set');
  const commit = runCommit();
  const model = createAnthropicClient({ apiKey: key });
  const questions = new Map(loadQuestions().questions.map((q) => [q.id, q]));
  const dir = join(run, '.private', 'ledgers');
  const files = readdirSync(dir).filter((f) => f.endsWith(`.${arm}.r${repeat}.json`)).sort();
  mkdirSync(out, { recursive: true });
  const spendLog = fileURLToPath(new URL('../../runs/spend.jsonl', import.meta.url));
  let spent = 0;
  for (const f of files) {
    const id = f.split('.')[0]!;
    if (existsSync(join(out, `${id}.json`))) continue;
    if (spent >= maxUsd) { console.log(`stopped before ${id}: --max-usd reached`); break; }
    const q = questions.get(id) ?? (() => { throw new Error(`no question ${id}`); })();
    const started = Date.now();
    const options = (q.dateRange ? { dateRange: q.dateRange } : {}) as TaskOptions;
    const r = await runPipelineInMemory(q.question, options, { arm: arm === 'loop' ? 'off' : (arm as 'off' | 'on' | 'control'), valyu: noValyu, model, replayAllFrom: ledgerFrom(join(dir, f)) });
    const secs = (Date.now() - started) / 1000;
    spent += r.costUsd.model;
    appendFileSync(spendLog, JSON.stringify({ at: new Date().toISOString(), script: 'replay-writer', label: `${run.replace(/\\/g, '/').split('/').pop()} ${id} ${arm}`, costUsd: r.costUsd.model }) + '\n');
    writeFileSync(join(out, `${id}.json`), JSON.stringify({ commit, result: r.result, question: q.question, costUsd: r.costUsd.model, secs }) + '\n');
    console.log(`${id} ${r.result.outcome} sentences ${r.result.sentences.length} $${r.costUsd.model.toFixed(4)} (replayed: valyu $${r.costUsd.valyu.toFixed(4)} counted, $0 spent)`);
  }
  console.log(`writer spend this run: $${spent.toFixed(4)}`);
}
