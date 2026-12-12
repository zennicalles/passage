/* eslint-disable no-console -- a command-line script: its printed lines are question ids, counts and costs */
// Scores a run of real tasks on the deployed service from the task views the reviewer sees (GET /tasks/<id>), saved
// to a folder as <qid>.json: per question the outcome, which expected studies the kept sources are (identity only,
// never text), every code check's result, cost and wall time. $0: no model or Valyu call.
//   node --conditions=source src/run/score-deployed.ts --views <dir> --out <file.json>
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Source, TaskView } from '@research-service/shared';
import { checkTask } from '../checks/report-checks.ts';
import { loadQuestions } from '../questions/load.ts';
import type { Question } from '../questions/schema.ts';
import { recall, resultsOfSource } from '../retrieval/score.ts';

export type DeployedRow = {
  question: string; kind: string; taskId: string; outcome: string | undefined;
  found: string[]; missed: string[]; total: number;
  checks: { pass: number; fail: string[]; notMeasured: number };
  costUsd: number; wallSecs: number | null;
};

export function scoreView(q: Question, view: TaskView, unreachable: Set<string>): DeployedRow {
  const sources = ((view as { sources?: Source[] }).sources ?? []);
  const r = recall(q.expected, sources.flatMap(resultsOfSource), unreachable);
  const checks = checkTask({ task: view });
  const wall = view.startedAt && view.finishedAt ? (Date.parse(view.finishedAt) - Date.parse(view.startedAt)) / 1000 : null;
  return {
    question: q.id, kind: q.kind, taskId: view.id, outcome: view.outcome,
    found: r.found, missed: r.missed, total: r.total,
    checks: { pass: checks.filter((c) => c.status === 'pass').length, fail: checks.filter((c) => c.status === 'fail').map((c) => `${c.name}: ${c.detail.slice(0, 120)}`), notMeasured: checks.filter((c) => c.status === 'not_measured').length },
    costUsd: view.costUsd ?? 0, wallSecs: wall,
  };
}

/** A ledger step as exported from the deployed store (steps.json: task id -> steps); text values are not read. */
export type StepRow = { kind: string; receipts?: { attempts?: number }[] };

/** Per task: Valyu searches and model calls (paid steps), and how many paid calls needed more than one attempt. */
export function stepCounts(steps: Record<string, StepRow[]>, taskIds: string[]) {
  const per = taskIds.map((id) => steps[id] ?? []);
  const receipts = per.flat().flatMap((s) => s.receipts ?? []);
  const mean = (f: (s: StepRow[]) => number) => per.reduce((n, s) => n + f(s), 0) / per.length;
  return {
    tasks: per.length,
    searchesMean: mean((s) => s.filter((x) => x.kind === 'valyu').length),
    modelCallsMean: mean((s) => s.filter((x) => x.kind === 'model').length),
    paidCalls: receipts.length,
    paidCallsRetried: receipts.filter((r) => (r.attempts ?? 1) > 1).length,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const views = flag('--views'), out = flag('--out'), tasksFile = flag('--tasks'), stepsFile = flag('--steps');
  const computeOf: number[] = [];
  // One claim is one run: with --tasks (the run's own task list), views of any other task in the folder are left out.
  const inRun = tasksFile ? new Set((JSON.parse(readFileSync(tasksFile, 'utf8')) as { taskId: string }[]).map((t) => t.taskId)) : undefined;
  if (!views || !out) throw new Error('usage: --views <dir> --out <file.json>');
  const questions = new Map(loadQuestions().questions.map((q) => [q.id, q]));
  const reach = JSON.parse(readFileSync(new URL('../../questions/reachability.json', import.meta.url), 'utf8')) as { studies: { study: string; reachable: boolean }[] };
  const unreachable = new Set(reach.studies.filter((s) => !s.reachable).map((s) => s.study));
  const rows: DeployedRow[] = [];
  for (const f of readdirSync(views).filter((x) => x.endsWith('.json')).sort()) {
    const q = questions.get(f.slice(0, -5));
    if (!q) continue;
    const view = JSON.parse(readFileSync(join(views, f), 'utf8')) as TaskView;
    if (inRun && !inRun.has(view.id)) continue;
    const row = scoreView(q, view, unreachable);
    computeOf.push((view as { cost?: { byKind?: { computeUsd?: number } } }).cost?.byKind?.computeUsd ?? 0);
    rows.push(row);
    console.log(`${row.question} ${String(row.outcome).padEnd(16)} found ${row.found.length}/${row.total}  checks fail [${row.checks.fail.join(',')}]  $${row.costUsd.toFixed(4)}  ${row.wallSecs ?? '?'} s`);
  }
  const done = rows.filter((r) => r.outcome === 'complete' || r.outcome === 'complete_partial');
  const summary = {
    ...(tasksFile ? { taskList: tasksFile.replace(/\\/g, '/').replace(/^.*?agents\//, 'agents/') } : {}),
    tasks: rows.length,
    outcomes: rows.reduce<Record<string, number>>((m, r) => ({ ...m, [String(r.outcome)]: (m[String(r.outcome)] ?? 0) + 1 }), {}),
    found: done.reduce((n, r) => n + r.found.length, 0), expected: done.reduce((n, r) => n + r.total, 0),
    tasksWithAFailedCheck: done.filter((r) => r.checks.fail.length).length,
    failedChecks: done.flatMap((r) => r.checks.fail.map((f) => f.split(':')[0]!)).reduce<Record<string, number>>((m, id) => ({ ...m, [id]: (m[id] ?? 0) + 1 }), {}),
    costUsd: { total: rows.reduce((n, r) => n + r.costUsd, 0), max: Math.max(...rows.map((r) => r.costUsd)) },
    wallSecs: { median: [...done.map((r) => r.wallSecs ?? 0)].sort((a, b) => a - b)[Math.floor(done.length / 2)] ?? null },
    completedCostUsd: { mean: done.reduce((n, r) => n + r.costUsd, 0) / done.length, min: Math.min(...done.map((r) => r.costUsd)), max: Math.max(...done.map((r) => r.costUsd)) },
    computeUsd: { mean: computeOf.reduce((n, x) => n + x, 0) / computeOf.length },
    ...(stepsFile ? { steps: stepCounts(JSON.parse(readFileSync(stepsFile, 'utf8')) as Record<string, StepRow[]>, rows.map((r) => r.taskId)) } : {}),
  };
  writeFileSync(out, JSON.stringify({ summary, rows }, null, 1) + '\n');
  console.log(JSON.stringify(summary));
}
