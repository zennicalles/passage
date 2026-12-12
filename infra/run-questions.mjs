#!/usr/bin/env node
// Run a set of questions as real tasks on the deployed service and record their ids. Costs money: pass --paid.
//   [API_ACCESS=private] node infra/run-questions.mjs --paid <questions.json> <out dir>
// questions.json: { questions: [{ id, question, options }] } (the evals file format).
// Writes <out dir>/tasks.json  [{ questionId, taskId, createdAt }]  as tasks are created, and <out dir>/run-info.json
// (deployed commit, model, counts) at the end. Each POST carries an Idempotency-Key made from the question id, so a
// rerun picks up the same tasks instead of paying again. At most 4 run at once, the queue's own limit.
// Stops creating tasks at the first task that fails with out_of_credit (a supplier's 402) and says so.
/* global fetch, AbortSignal */
// A command-line tool: its printed lines are its output. They carry only question ids, task ids, statuses, outcomes
// and costs, never a key, a token or a whole response body.
/* eslint-disable no-console */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [flag, questionsPath, outDir] = process.argv.slice(2);
if (flag !== '--paid' || !questionsPath || !outDir) {
  console.error('usage: node infra/run-questions.mjs --paid <questions.json> <out dir>   (runs real, paid tasks)');
  process.exit(1);
}
const env = {
  ...process.env,
  CLOUDSDK_ACTIVE_CONFIG_NAME: process.env.GCP_CONFIG ?? 'valyu',
  ...(process.env.GCP_PROJECT ? { CLOUDSDK_CORE_PROJECT: process.env.GCP_PROJECT } : {}), // else the configuration's project
  CLOUDSDK_CORE_DISABLE_PROMPTS: '1',
};
const REGION = process.env.GCP_REGION ?? 'europe-west1';
// gcloud.cmd on Windows needs a shell; arguments here are fixed strings, never secrets.
const gcloud = (args) => execFileSync('gcloud', args, { env, encoding: 'utf8', shell: process.platform === 'win32' }).trim();

// Secrets stay in this process's memory: never printed, never on a command line.
const reviewerKey = JSON.parse(gcloud(['secrets', 'versions', 'access', 'latest', '--secret=api-keys'])).reviewer;
const idToken = (process.env.API_ACCESS ?? 'public') === 'private' ? gcloud(['auth', 'print-identity-token']) : '';
const apiUrl = gcloud(['run', 'services', 'describe', 'api', `--region=${REGION}`, '--format=value(status.url)']);
const workerEnv = gcloud(['run', 'services', 'describe', 'worker', `--region=${REGION}`,
  '--format=value(spec.template.spec.containers[0].env)']);
const modelId = /'name': 'MODEL_ID', 'value': '([^']+)'/.exec(workerEnv)?.[1] ?? 'code default';

async function api(path, init = {}) {
  const headers = { authorization: `Bearer ${reviewerKey}`, ...init.headers };
  if (idToken) headers['x-serverless-authorization'] = `Bearer ${idToken}`;
  const res = await fetch(apiUrl + path, { ...init, headers, signal: AbortSignal.timeout(30_000) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { questions } = JSON.parse(readFileSync(questionsPath, 'utf8'));
mkdirSync(outDir, { recursive: true });
const health = (await api('/health')).body;
const started = new Date().toISOString();
const created = [];
const finished = new Map(); // taskId -> { status, outcome, costUsd }
let outOfCredit = null;

const save = () => writeFileSync(join(outDir, 'tasks.json'), JSON.stringify(created, null, 2) + '\n');

// The api lets one client run 2 tasks at once; 4 client ids let the run keep 4 in flight, like 4 users.
const clientFor = (q) => `deployed-run-${questions.indexOf(q) % 4}`;
let dayCapHit = null;

async function create(q) {
  for (;;) {
    const { status, body } = await api('/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `deployed-run-1:${q.id}`, 'x-client-id': clientFor(q) },
      body: JSON.stringify({ question: q.question, ...(q.options && Object.keys(q.options).length ? { options: q.options } : {}) }),
    });
    if (status === 200 || status === 201 || status === 202) return body.task;
    if (status === 429 && body.error?.code === 'daily_cap_reached') return null; // waiting would mean waiting for midnight
    if (status === 429 || status === 503) {
      const wait = body.error?.retryAfterSeconds ?? 30;
      console.log(`${q.id}: ${status} ${body.error?.code}, waiting ${wait}s`);
      await sleep(wait * 1000);
      continue;
    }
    throw new Error(`${q.id}: POST answered ${status} ${body.error?.code ?? ''} ${body.error?.message ?? ''}`);
  }
}

async function waitFinal(taskId, qid) {
  for (;;) {
    const { status, body } = await api(`/tasks/${taskId}`);
    if (status === 200 && (body.status === 'completed' || body.status === 'failed')) {
      const k = body.cost?.byKind ?? {};
      const r = { status: body.status, outcome: body.outcome, costUsd: body.costUsd, valyuUsd: k.valyuUsd ?? 0, modelUsd: k.modelUsd ?? 0, computeUsd: k.computeUsd ?? 0 };
      console.log(`${qid} ${taskId}: ${r.status}${r.outcome ? ' / ' + r.outcome : ''}, $${r.costUsd}`);
      if (r.outcome === 'out_of_credit' && !outOfCredit) outOfCredit = qid;
      finished.set(taskId, r);
      return;
    }
    await sleep(10_000);
  }
}

console.log(`api ${apiUrl}, commit ${health.commit}, model ${modelId}, ${questions.length} questions`);
const queue = [...questions];
const running = new Set();
while (queue.length || running.size) {
  while (queue.length && running.size < 4 && !outOfCredit && !dayCapHit) {
    const q = queue.shift();
    const task = await create(q);
    if (!task) { dayCapHit = q.id; queue.unshift(q); console.log(`STOP: ${q.id} refused, daily cap reached`); break; }
    if (!created.some((c) => c.taskId === task.id)) created.push({ questionId: q.id, taskId: task.id, createdAt: task.createdAt });
    save();
    console.log(`${q.id} -> ${task.id}`);
    const p = waitFinal(task.id, q.id).finally(() => running.delete(p));
    running.add(p);
  }
  if (dayCapHit && queue.length) {
    console.log(`STOP: daily cap reached at ${dayCapHit}; ${queue.length} questions not sent`);
    queue.length = 0;
  }
  if (outOfCredit && queue.length) {
    console.log(`STOP: ${outOfCredit} failed with out_of_credit; ${queue.length} questions not sent`);
    queue.length = 0;
  }
  if (running.size) await Promise.race(running);
}

const results = [...finished.values()];
const sum = (field) => Math.round(results.reduce((s, r) => s + (r[field] ?? 0), 0) * 1e6) / 1e6;
const info = {
  api: apiUrl,
  commit: health.commit,
  model: modelId,
  started,
  finished: new Date().toISOString(),
  questions: questions.length,
  created: created.length,
  completed: results.filter((r) => r.status === 'completed').length,
  failed: results.filter((r) => r.status === 'failed').length,
  stoppedAt: outOfCredit ?? dayCapHit,
  totalCostUsd: sum('costUsd'),
  valyuUsd: sum('valyuUsd'),
  modelUsd: sum('modelUsd'),
  computeUsd: sum('computeUsd'),
};
writeFileSync(join(outDir, 'run-info.json'), JSON.stringify(info, null, 2) + '\n');
console.log(JSON.stringify(info));
