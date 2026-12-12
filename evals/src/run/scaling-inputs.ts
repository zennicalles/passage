/* eslint-disable no-console -- a command-line script: it prints a file name and counts only */
// The inputs of the scaling table (src/scaling.ts), from the deployed 20-task run and from the code, saved so the
// scaling-arithmetic claim can be rebuilt without the run's exports:
//   node --conditions=source src/run/scaling-inputs.ts --from <run export folder>
// The run export folder holds tasks.json (the run's task list), views/<question>.json (each task's served view) and
// steps.json (each task's ledger steps, with their cost lines). Only timings and counts are kept: no question, query,
// source or text. A task not in the run's task list (a later crash-check task) is left out.
// The limits are read where they are set: the queue's concurrency in infra/setup.sh, the caps in the api's store
// defaults, the polling pace in the api's task view, and the model's per-minute token limits from a dated record of a
// real call's rate-limit headers (packages/providers/measurements/anthropic-rate-limits.json). Vercel's Hobby allowance is the one figure taken from the provider's published plan.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PollRule, ScalingInputs, TaskInputs } from '../scaling.ts';

const app = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));
const read = (p: string) => readFileSync(p, 'utf8');
const num = (s: string) => Number(s.replace(/_/g, ''));

/** One match of a pattern in a source file, or a stop: a changed file must be read again, not guessed. */
function find(file: string, re: RegExp): RegExpMatchArray {
  const m = read(app(file)).match(re);
  if (!m) throw new Error(`${file}: the expected setting was not found (${re.source}); read the file and update this script`);
  return m;
}

export function pollRuleFrom(source: string): PollRule {
  const fn = source.match(/export function pollAfterMs[\s\S]*?\n}/)?.[0];
  if (!fn) throw new Error('pollAfterMs not found');
  const below = [...fn.matchAll(/if \(age < ([\d_]+)\) return ([\d_]+);/g)].map((m) => [num(m[1]!), num(m[2]!)] as [number, number]);
  const after = fn.match(/\n {2}return ([\d_]+);\n}$/)?.[1];
  if (below.length === 0 || after === undefined) throw new Error('pollAfterMs: the pacing steps were not found');
  return { below, afterMs: num(after) };
}

type Line = { kind: string; units: number };
type Step = { kind: string; lines?: Line[] };
type View = { id: string; status: string; createdAt: string; startedAt: string; finishedAt: string; progress: { searches: unknown[] } };

export function taskInputs(fromDir: string): { tasks: TaskInputs[]; commit: string } {
  const list = JSON.parse(read(join(fromDir, 'tasks.json'))) as { questionId: string; taskId: string }[];
  const steps = JSON.parse(read(join(fromDir, 'steps.json'))) as Record<string, Step[]>;
  const views = new Map(readdirSync(join(fromDir, 'views')).map((f) => {
    const v = JSON.parse(read(join(fromDir, 'views', f))) as View;
    return [v.id, v] as const;
  }));
  const info = JSON.parse(read(join(fromDir, 'run-info.json'))) as { commit: string };
  const tasks = list.map(({ questionId, taskId }) => {
    const v = views.get(taskId);
    const st = steps[taskId];
    if (!v || !st) throw new Error(`${questionId}: no view or no ledger steps`);
    const lines = st.flatMap((s) => s.lines ?? []);
    const units = (kind: string) => lines.filter((l) => l.kind === kind).reduce((a, l) => a + l.units, 0);
    const t0 = Date.parse(v.createdAt);
    return {
      questionId, status: v.status,
      startedMs: Date.parse(v.startedAt) - t0, finishedMs: Date.parse(v.finishedAt) - t0,
      searches: v.progress.searches.length, modelCalls: st.filter((s) => s.kind === 'model').length,
      inputTokens: units('model_input_tokens'), outputTokens: units('model_output_tokens'), thinkingTokens: units('model_thinking_tokens'),
    };
  });
  return { tasks, commit: info.commit };
}

function main(): void {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    if (i < 0 || !process.argv[i + 1]) throw new Error('usage: --from <run export folder>');
    return process.argv[i + 1]!;
  };
  const { tasks, commit } = taskInputs(arg('--from'));
  const rateFile = 'packages/providers/measurements/anthropic-rate-limits.json';
  const rate = JSON.parse(read(app(rateFile))) as { readAt: string; model: string; limitsPerMinute: Record<string, number> };
  const perMinute = (k: string) => {
    const v = rate.limitsPerMinute[k];
    if (typeof v !== 'number') throw new Error(`${rateFile}: no ${k}`);
    return v;
  };
  const out: ScalingInputs & { limitsSource: Record<string, string> } = {
    run: 'the deployed 20-task run (task views from GET /tasks/<id>, ledger steps)', commit, tasks,
    pollRule: pollRuleFrom(read(app('apps/api/src/store/docs.ts'))),
    limits: {
      queueAtOnce: num(find('infra/setup.sh', /--max-concurrent-dispatches=(\d+)/)[1]!),
      taskCapUsd: num(find('apps/api/src/store/store.ts', /taskCapUsd: ([\d.]+)/)[1]!),
      dailyCapUsd: num(find('apps/api/src/store/store.ts', /dailyCapUsd: ([\d.]+)/)[1]!),
      vercelCallsAMonth: 1_000_000,
      inputTokensAMinute: perMinute('input-tokens-limit'), outputTokensAMinute: perMinute('output-tokens-limit'),
    },
    budgetWritesPerTask: 2,
    pageCallsPerTask: 2,
    limitsSource: {
      queueAtOnce: 'infra/setup.sh (Cloud Tasks --max-concurrent-dispatches)',
      taskCapUsd: 'apps/api/src/store/store.ts (DEFAULT_STORE_CONFIG)', dailyCapUsd: 'apps/api/src/store/store.ts (DEFAULT_STORE_CONFIG)',
      vercelCallsAMonth: "Vercel's Hobby plan: 1M function invocations a month (published allowance)",
      tokens: `${rateFile}: ${rate.model}'s rate-limit headers, read ${rate.readAt}`,
      pollRule: 'apps/api/src/store/docs.ts (pollAfterMs)',
      budgetWritesPerTask: 'the reservation at POST /tasks and the settlement at the final commit',
      pageCallsPerTask: 'the home page and the task page\'s render after submit, each one function call: browser requests on a production web build (link prefetch off); the site gate is not counted as its own call',
    },
  };
  const file = 'runs/deployed-run-1/scaling-inputs.json';
  writeFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), `${JSON.stringify(out, null, 1)}\n`);
  console.log(`${file}: ${tasks.length} tasks, run commit ${commit}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
