/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Valyu's own DeepResearch product as the outside arm (12 Dec): the 13 held-out questions in `fast` mode,
// Valyu's default settings (their product as shipped), plus the same date range our system is given on
// time-scoped questions. Lives only in evals/; no app imports it.
//   node --env-file=<.env> src/outside/deepresearch.ts --out runs/deepresearch-heldout-1 [--resume]
// --resume skips questions already saved, and polls a task Valyu already holds for a question (found by its exact
// query in Valyu's task list) instead of paying for it again. Network errors while polling are retried.
// The key is read from VALYU_API_KEY and never printed or saved. Each task's cost is logged to
// runs/valyu-spend.jsonl from the cost Valyu reports for it. Full responses go to <out>/.private/ (git-ignored);
// <out>/tasks.json keeps ids, status, timing and cost.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadQuestions } from '../questions/load.ts';
import type { Question } from '../questions/schema.ts';

const API = 'https://api.valyu.ai/v1/deepresearch/tasks';
/** Pay-as-you-go price: "1,600 credits per $10" (docs.valyu.ai/pricing, read 12 Dec). fast = 25 credits a task. */
export const USD_PER_CREDIT = 10 / 1600;
export const MAX_TASKS = 13; // the other 27 are run only after the first 13 are reviewed
const CONCURRENCY = 2; // Valyu's pay-as-you-go limit on tasks at once
const POLL_MS = 5_000;
const TASK_LIMIT_MS = 15 * 60_000; // Valyu's recommended client timeout for fast
const LEDGER = fileURLToPath(new URL('../../runs/valyu-spend.jsonl', import.meta.url));

export function createBody(q: Question): Record<string, unknown> {
  const search: Record<string, string> = {};
  if (q.dateRange?.from) search.start_date = q.dateRange.from;
  if (q.dateRange?.to) search.end_date = q.dateRange.to;
  return { query: q.question, mode: 'fast', output_formats: ['markdown'], ...(Object.keys(search).length ? { search } : {}) };
}

async function call(method: 'GET' | 'POST', url: string, body?: unknown): Promise<{ http: number; json: Record<string, unknown> }> {
  // A GET is safe to repeat: retry network errors. A POST is never repeated here (it could create a second paid task).
  for (let attempt = 1; ; attempt++) {
    try {
      return await callOnce(method, url, body);
    } catch (e) {
      if (method === 'POST' || attempt >= 6) throw e;
      await new Promise((r) => setTimeout(r, 5_000 * attempt));
    }
  }
}

async function callOnce(method: 'GET' | 'POST', url: string, body?: unknown): Promise<{ http: number; json: Record<string, unknown> }> {
  const key = process.env.VALYU_API_KEY;
  if (!key) throw new Error('VALYU_API_KEY is not set (pass --env-file)');
  const res = await fetch(url, {
    method,
    headers: { 'x-api-key': key, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60_000),
  });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // a non-JSON body: only the status is kept
  }
  return { http: res.status, json };
}

type TaskRecord = { questionId: string; id: string | null; status: string; http: number; secs: number; credits: number | null; costUsd: number | null; error?: string };

/** Tasks Valyu already holds, by exact query: so a resumed run never pays twice for one question. */
async function heldTasks(): Promise<Map<string, string>> {
  const r = await call('GET', 'https://api.valyu.ai/v1/deepresearch/list?limit=50');
  const list = (Array.isArray(r.json) ? r.json : []) as { deepresearch_id?: string; status?: string; query?: string; mode?: string }[];
  const held = new Map<string, string>();
  for (const t of list) if (t.deepresearch_id && t.query && t.mode === 'fast' && !['failed', 'cancelled'].includes(String(t.status))) held.set(t.query, t.deepresearch_id);
  return held;
}

async function runOne(q: Question, out: string, heldId?: string): Promise<TaskRecord> {
  const started = Date.now();
  const created = heldId ? { http: 200, json: { deepresearch_id: heldId } as Record<string, unknown> } : await call('POST', API, createBody(q));
  const id = typeof created.json.deepresearch_id === 'string' ? created.json.deepresearch_id : null;
  if (id && !heldId) appendFileSync(join(out, 'created.jsonl'), JSON.stringify({ questionId: q.id, id, at: new Date().toISOString() }) + '\n');
  if (!id) return { questionId: q.id, id: null, status: 'not_created', http: created.http, secs: 0, credits: null, costUsd: null, error: String(created.json.error ?? '').slice(0, 200) };
  let last: { http: number; json: Record<string, unknown> };
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    last = await call('GET', `${API}/${id}/status`);
    const status = String(last.json.status ?? '');
    if (['completed', 'failed', 'cancelled'].includes(status)) break;
    if (Date.now() - started > TASK_LIMIT_MS) break;
  }
  writeFileSync(join(out, '.private', `${q.id}.json`), JSON.stringify(last.json, null, 1) + '\n');
  const credits = typeof last.json.cost_credits === 'number' ? last.json.cost_credits : typeof last.json.cost === 'number' ? last.json.cost : null;
  const record: TaskRecord = {
    questionId: q.id, id, status: String(last.json.status ?? 'unknown'), http: last.http, secs: Math.round((Date.now() - started) / 1000),
    credits, costUsd: credits === null ? null : credits * USD_PER_CREDIT,
    ...(last.json.error ? { error: String(last.json.error).slice(0, 200) } : {}),
  };
  appendFileSync(LEDGER, JSON.stringify({
    at: new Date().toISOString(), script: 'deepresearch', label: `${q.id} fast`, http: record.http, txId: id,
    // An unreported cost is logged at the mode's full price: a running task that ended is charged in full.
    costUsd: record.costUsd ?? 25 * USD_PER_CREDIT, ms: record.secs * 1000,
  }) + '\n');
  console.log(`${q.id}: ${record.status} in ${record.secs}s, ${credits ?? '?'} credits`);
  return record;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--out');
  const out = i > 0 ? process.argv[i + 1] : undefined;
  if (!out) throw new Error('usage: node src/outside/deepresearch.ts --out <run folder>');
  const resume = process.argv.includes('--resume');
  if (existsSync(join(out, 'tasks.json'))) throw new Error(`${out} already holds a finished run`);
  if (!resume && existsSync(join(out, '.private'))) throw new Error(`${out} holds a partial run: pass --resume`);
  const split = JSON.parse(readFileSync(new URL('../../questions/split.json', import.meta.url), 'utf8')) as { heldOut: string[] };
  const questions = loadQuestions().questions.filter((q) => split.heldOut.includes(q.id));
  if (questions.length > MAX_TASKS) throw new Error(`${questions.length} tasks is more than the ${MAX_TASKS} allowed`);
  mkdirSync(join(out, '.private'), { recursive: true });
  console.log(`${questions.length} DeepResearch fast tasks, at most $${(questions.length * 25 * USD_PER_CREDIT).toFixed(2)}`);
  const saved = (id: string) => existsSync(join(out, '.private', `${id}.json`));
  const held = resume ? await heldTasks() : new Map<string, string>();
  const queue = questions.filter((q) => !saved(q.id));
  const records: TaskRecord[] = [];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let q = queue.shift(); q; q = queue.shift()) records.push(await runOne(q, out, held.get(q.question)));
  }));
  // Questions saved by an earlier, interrupted attempt: their records are rebuilt from the saved responses.
  for (const q of questions.filter((x) => saved(x.id) && !records.some((r) => r.questionId === x.id))) {
    const d = JSON.parse(readFileSync(join(out, '.private', `${q.id}.json`), 'utf8')) as Record<string, unknown>;
    const credits = typeof d.cost_credits === 'number' ? d.cost_credits : null;
    records.push({ questionId: q.id, id: String(d.deepresearch_id ?? ''), status: String(d.status ?? 'unknown'), http: 200, secs: 0, credits, costUsd: credits === null ? null : credits * USD_PER_CREDIT });
  }
  records.sort((a, b) => a.questionId.localeCompare(b.questionId));
  writeFileSync(join(out, 'tasks.json'), JSON.stringify({ product: 'Valyu DeepResearch', mode: 'fast', startedAt: new Date().toISOString(), tasks: records }, null, 1) + '\n');
  const total = records.reduce((s, r) => s + (r.costUsd ?? 0), 0);
  console.log(`done: ${records.filter((r) => r.status === 'completed').length}/${records.length} completed, $${total.toFixed(3)}`);
}
