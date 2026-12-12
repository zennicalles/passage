/* eslint-disable no-console -- a command-line script: its printed lines are question ids, arms, counts and costs */
// The before/after of named-study search, run on a question list through the retrieval arms (arms.ts), each arm whole.
//   node --conditions=source --env-file=<.env> src/run/arms-run.ts --run <runId> --questions heldout|dev|q01,q02 [--arms off,on,control,loop] [--repeat 1] --paid
//   node --conditions=source src/run/arms-run.ts --run <runId> --fake        $0 dry run: the research package's saved Q2 responses, a scripted model
// Writes the run folder (run-folder.ts): questions/<id>.r<n>.json, run.json, and per arm the full retrieval ledger in
// .private/ledgers/<id>.<arm>.r<n>.json (git-ignored), so a writer can be replayed on the same evidence at no Valyu cost.
// Then passes every row through the table gate (gate.ts) and writes retrieval.json and gate.json.
// Money: stops at the first out-of-credit answer (402), and before a question if the run's live spend has passed $5 Valyu or $15 model (the eval run caps), and
// appends each arm's live spend to runs/valyu-spend.jsonl and runs/spend.jsonl.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import { createConverseClient, type ConverseClient, type RetrievalRun } from '@research-service/research/evals';
import { loadQuestions } from '../questions/load.ts';
import type { Question } from '../questions/schema.ts';
import { runQuestionArms, type ArmName, type QuestionArms } from '../retrieval/arms.ts';
import { gateRows, rowsWithoutChange, TableRefused, type ArmRow, type ArmSpec, type Plan } from '../score/gate.ts';
import { summariseRetrieval } from '../retrieval/summarise.ts';
import { q2, q2Model, savedValyu } from '../testing/q2.ts';
import { openRun, readRepeats } from './run-folder.ts';

export const CAPS_USD = { valyu: 5, model: 15 };
const RUNS = fileURLToPath(new URL('../../runs/', import.meta.url));

/** Each arm's proof rules: what its requests must show (gate.ts rule 3). */
export const ARM_SPECS: Record<string, ArmSpec> = {
  off: { id: 'off', namedSearch: false, extraSearches: false },
  on: { id: 'on', namedSearch: true, perArm: true },
  control: { id: 'control', namedSearch: false, extraSearches: true, perArm: true },
  loop: { id: 'loop' },
};

/** A provider outage or out-of-credit is a harness fault (rerun allowed); anything else is the arm's own failure. */
export const isHarnessFault = (msg: string) => /out_of_credit|402|ECONN|ETIMEDOUT|fetch failed|provider_error|5\d\d/i.test(msg);

export function rowsOf(results: QuestionArms[], arms: string[], attempt = 1): ArmRow<{ found: number; total: number }>[] {
  return results.flatMap((r) => arms.map((arm) => {
    const s = r.arms[arm as ArmName];
    const err = r.errors[arm as ArmName];
    return {
      questionId: r.question, arm, attempt,
      outcome: s ? 'complete' : 'failed', harnessFault: !s && !!err && isHarnessFault(err),
      requests: s?.requests ?? [], scores: s ? { found: s.found.length, total: s.total } : null,
    };
  }));
}

function serialise(run: RetrievalRun): string {
  return JSON.stringify({ ...run, ledger: { ...run.ledger, steps: [...run.ledger.steps] } }) + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const runId = flag('--run');
  const fake = process.argv.includes('--fake');
  const paid = process.argv.includes('--paid');
  if (!runId || fake === paid) throw new Error('usage: --run <id> (--paid --questions <heldout|dev|ids> | --fake) [--arms off,on,control,loop] [--repeat n]');
  const arms = (flag('--arms') ?? 'off,on,control').split(',') as ArmName[];
  const repeat = Number(flag('--repeat') ?? 1);

  let questions: Question[];
  let unreachable = new Set<string>();
  if (fake) questions = [q2];
  else {
    const split = JSON.parse(readFileSync(new URL('../../questions/split.json', import.meta.url), 'utf8')) as { dev: string[]; heldOut: string[] };
    const which = flag('--questions') ?? '';
    const ids = which === 'heldout' ? split.heldOut : which === 'dev' ? split.dev : which.split(',');
    const all = loadQuestions().questions;
    questions = ids.map((id) => all.find((q) => q.id === id) ?? (() => { throw new Error(`no question ${id}`); })());
    const reach = JSON.parse(readFileSync(new URL('../../questions/reachability.json', import.meta.url), 'utf8')) as { studies: { study: string; reachable: boolean }[] };
    unreachable = new Set(reach.studies.filter((s) => !s.reachable).map((s) => s.study));
  }

  const key = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} is not set`); return v; };
  const live = fake ? { valyu: savedValyu(), model: q2Model() } : { valyu: createValyuClient({ apiKey: key('VALYU_API_KEY') }), model: createAnthropicClient({ apiKey: key('ANTHROPIC_API_KEY') }) };
  const converse: ConverseClient | undefined = arms.includes('loop') && !fake ? createConverseClient({ apiKey: key('ANTHROPIC_API_KEY') }) : undefined;
  const runsDir = fake ? join(RUNS, '.private', 'fake') : RUNS;
  const run = openRun(runsDir, runId, live);
  const ledgers = join(run.dir, '.private', 'ledgers');
  mkdirSync(ledgers, { recursive: true });
  const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim();
  const startedAt = new Date().toISOString();
  let converseUsd = 0;
  const spent = () => ({ valyu: run.valyu.liveSpentUsd, model: run.model.liveSpentUsd + converseUsd });

  const results: QuestionArms[] = [];
  let outOfCredit = false; // the key's balance cannot be read: the first 402 stops the whole run
  const queue = [...questions];
  const worker = async () => {
    for (let q = queue.shift(); q; q = queue.shift()) {
      const s = spent();
      if (outOfCredit) return;
      if (s.valyu > CAPS_USD.valyu || s.model > CAPS_USD.model) { console.log(`stopped before ${q.id}: run cap reached`); return; }
      const r = await runQuestionArms(q, {
        valyu: run.valyu, model: run.model, unreachable, arms, ...(converse ? { converse } : {}),
        onRun: (arm, rr) => {
          writeFileSync(join(ledgers, `${q.id}.${arm}.r${repeat}.json`), serialise(rr));
          if (arm === 'loop' && !fake) converseUsd += rr.costUsd.model;
        },
      });
      if (Object.values(r.errors).some((e) => /out_of_credit|\b402\b/i.test(String(e)))) { outOfCredit = true; console.log(`OUT OF CREDIT at ${q.id}: stopping the run`); }
      run.saveQuestion(r, repeat);
      results.push(r);
      const line = arms.map((a) => r.arms[a] ? `${a} ${r.arms[a]!.found.length}/${r.arms[a]!.total}` : `${a} FAILED`).join('  ');
      console.log(`${q.id}  ${line}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, questions.length) }, worker));
  // Spend is logged once, as the run's own live total. (Per-question before/after deltas over-counted: with 4
  // questions in flight, each delta also held the others' spend.)
  if (!fake) {
    const at = new Date().toISOString(), s = spent();
    appendFileSync(join(RUNS, 'valyu-spend.jsonl'), JSON.stringify({ at, script: 'arms-run', label: runId, costUsd: s.valyu }) + '\n');
    appendFileSync(join(RUNS, 'spend.jsonl'), JSON.stringify({ at, script: 'arms-run', label: runId, costUsd: s.model }) + '\n');
  }

  run.saveRecord({
    runId, commit, startedAt, promptHashes: results[0]?.promptHashes ?? {}, models: { pipeline: fake ? 'scripted' : 'default' },
    capsUsd: CAPS_USD, questionIds: questions.map((q) => q.id), repeats: repeat,
  });
  const plan: Plan = { questionIds: questions.map((q) => q.id), arms: arms.filter((a) => a !== 'baseline').map((a) => ARM_SPECS[a]!) };
  const rows = rowsOf(results, plan.arms.map((a) => a.id));
  let gate: unknown;
  try {
    gateRows(plan, rows, () => ({ found: 0, total: 0 }));
    gate = { passed: true, rowsWithoutChange: Object.fromEntries(plan.arms.filter((a) => a.perArm).map((a) => [a.id, rowsWithoutChange(a, rows)])) };
  } catch (e) {
    if (!(e instanceof TableRefused)) throw e;
    gate = { passed: false, reasons: e.reasons };
  }
  writeFileSync(join(run.dir, 'gate.json'), JSON.stringify(gate, null, 1) + '\n');
  const split = new Set<string>(fake ? [] : (JSON.parse(readFileSync(new URL('../../questions/split.json', import.meta.url), 'utf8')) as { heldOut: string[] }).heldOut);
  writeFileSync(join(run.dir, 'retrieval.json'), JSON.stringify(summariseRetrieval(fake ? [q2] : loadQuestions().questions, readRepeats(run.dir), split), null, 1) + '\n');
  const s = spent();
  console.log(`gate ${JSON.stringify(gate)}\nlive spend this run: Valyu $${s.valyu.toFixed(4)}, model $${s.model.toFixed(4)}  -> ${run.dir}`);
}
