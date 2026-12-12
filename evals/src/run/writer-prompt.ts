/* eslint-disable no-console -- a command-line script: it prints counts only */
// The writer's prompt, exactly as a replay would send it, at no cost: each saved ledger is replayed step for step (as
// replay-writer.ts does) and the writer call is answered by a stub that keeps the prompt and refuses, so nothing is
// paid. Used to read which passages actually reached the writer after its input was cut to the limit.
//   node --conditions=source src/run/writer-prompt.ts --run runs/heldout-1 --arm on --out <dir inside .private> [--only q24,q28]
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPipelineInMemory } from '@research-service/research/evals';
import { ProviderFailure, type ModelClient, type TaskOptions } from '@research-service/shared';
import { loadQuestions } from '../questions/load.ts';
import { runCommit } from './guard.ts';
import { ledgerFrom, noValyu } from './replay-writer.ts';

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const run = flag('--run'), out = flag('--out'), arm = flag('--arm') ?? 'on', only = flag('--only')?.split(',');
  if (!run || !out || !resolve(out).replace(/\\/g, '/').includes('/.private/')) throw new Error('--run <dir> --out <dir inside a .private folder> [--arm on] [--only q1,q2]');
  const commit = runCommit();
  const questions = new Map(loadQuestions().questions.map((q) => [q.id, q]));
  const dir = join(run, '.private', 'ledgers');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'run.json'), JSON.stringify({ commit, run: run.replace(/\\/g, '/').split('/').pop(), arm, at: new Date().toISOString() }) + '\n');
  for (const f of readdirSync(dir).filter((x) => x.endsWith(`.${arm}.r1.json`)).sort()) {
    const id = f.split('.')[0]!;
    if (only && !only.includes(id)) continue;
    const prompts: string[] = [];
    const model: ModelClient = {
      generate: async (request) => { prompts.push(request.prompt); throw new ProviderFailure('model', 'rejected', false, 1, 400); },
      worstCaseUsd: () => 0.01,
    };
    const q = questions.get(id)!;
    // The stub refuses the writer, so the run ends with that failure; the prompt is all that is wanted.
    await runPipelineInMemory(q.question, (q.dateRange ? { dateRange: q.dateRange } : {}) as TaskOptions, { arm: arm as 'on', valyu: noValyu, model, replayAllFrom: ledgerFrom(join(dir, f)) }).catch(() => undefined);
    writeFileSync(join(out, `${id}.prompt.txt`), prompts[0] ?? '');
    console.log(id, 'live model calls', prompts.length, 'prompt chars', prompts[0]?.length ?? 0, 'passages offered', (prompts[0]?.match(/\bP\d+\b/g) ?? []).filter((x, i, a) => a.indexOf(x) === i).length);
  }
}
