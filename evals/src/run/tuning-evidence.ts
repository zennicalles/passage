/* eslint-disable no-console -- a command-line script: its printed lines are question ids, counts and costs */
// Runs the shipped retrieval, named-study search on ("on"), once on the writer's tuning questions, and saves each
// question's evidence in the layout the writer's replay reads (packages/research/experiments/writer/replay-writer.ts):
//   <out>/<label>-<Qid>-A-r1/run.json          { question }
//   <out>/<label>-<Qid>-A-r1/result.json       { sources, namedStudies }  (the sources the pipeline kept)
//   <out>/<label>-<Qid>-A-r1/valyu-calls.json  one entry per search: options and result count
//   <out>/<label>-<Qid>-A-r1/ledger.json       the full retrieval run
// Tuning questions only: the question texts are read from a writer comparison's for-evals folder, never from the
// held-out set. <out> holds publishers' text, so it must be under a .private folder (git-ignored).
//   node --conditions=source --env-file=<.env> src/run/tuning-evidence.ts --questions <for-evals dir> --out <dir> --label <label> --paid
// Money: stops at the first out-of-credit answer (402) and before a question once $2 Valyu or $2 model is spent;
// logs the run's live total to runs/valyu-spend.jsonl and runs/spend.jsonl.
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import { runRetrieval, type RetrievalRun } from '@research-service/research/evals';
import { openRun } from './run-folder.ts';

const RUNS = fileURLToPath(new URL('../../runs/', import.meta.url));
const CAP_USD = { valyu: 2, model: 2 };

/** The writer replay's search list: per search, the options it was sent with and whether it returned anything. */
export function valyuCallsOf(run: RetrievalRun) {
  return run.searches.map((s) => ({
    options: { includedSources: s.includedSources, searchType: s.family === 'web' ? 'web' : 'proprietary' },
    results: s.resultCount ?? 0,
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const [qdir, out, label] = [flag('--questions'), flag('--out'), flag('--label')];
  if (!qdir || !out || !label || !process.argv.includes('--paid')) throw new Error('usage: --questions <for-evals dir> --out <dir under .private> --label <label> --paid');
  if (!/[\\/]\.private([\\/]|$)/.test(out)) throw new Error('--out must be inside a .private folder: it holds publishers\' text');
  const questions = readdirSync(qdir).filter((f) => /^Q\d+-A-r1\.json$/.test(f)).sort().map((f) => {
    const e = JSON.parse(readFileSync(join(qdir, f), 'utf8')) as { question?: string };
    if (!e.question) throw new Error(`${f} has no question text`);
    return { id: f.replace(/-A-r1\.json$/, ''), question: e.question };
  });
  const key = (name: string) => { const v = process.env[name]; if (!v) throw new Error(`${name} is not set`); return v; };
  const run = openRun(RUNS, label, { valyu: createValyuClient({ apiKey: key('VALYU_API_KEY') }), model: createAnthropicClient({ apiKey: key('ANTHROPIC_API_KEY') }) });
  const spent = () => ({ valyu: run.valyu.liveSpentUsd, model: run.model.liveSpentUsd });
  let outOfCredit = false;
  const queue = [...questions];
  const worker = async () => {
    for (let q = queue.shift(); q; q = queue.shift()) {
      if (outOfCredit) return;
      const s = spent();
      if (s.valyu > CAP_USD.valyu || s.model > CAP_USD.model) { console.log(`stopped before ${q.id}: cap reached`); return; }
      const started = Date.now();
      try {
        const r = await runRetrieval(q.question, {} as never, { arm: 'on', valyu: run.valyu, model: run.model });
        const dir = join(out, `${label}-${q.id}-A-r1`);
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'run.json'), JSON.stringify({ question: q.question, arm: 'on', label }, null, 1) + '\n');
        writeFileSync(join(dir, 'result.json'), JSON.stringify({ sources: r.selection.sources, namedStudies: r.namedStudies }, null, 1) + '\n');
        writeFileSync(join(dir, 'valyu-calls.json'), JSON.stringify(valyuCallsOf(r), null, 1) + '\n');
        writeFileSync(join(dir, 'ledger.json'), JSON.stringify({ ...r, ledger: { ...r.ledger, steps: [...r.ledger.steps] } }) + '\n');
        const named = r.namedStudies.map((n) => `${n.name}:${n.status}`).join(', ');
        console.log(`${q.id}  ${r.selection.sources.length} sources, ${r.searches.length} searches, ${Math.round((Date.now() - started) / 1000)} s; named ${named || 'none'}`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (/out_of_credit|\b402\b/i.test(msg)) { outOfCredit = true; console.log(`OUT OF CREDIT at ${q.id}: stopping`); } else console.log(`${q.id} FAILED: ${msg.slice(0, 160)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  const at = new Date().toISOString(), s = spent();
  appendFileSync(join(RUNS, 'valyu-spend.jsonl'), JSON.stringify({ at, script: 'tuning-evidence', label, costUsd: s.valyu }) + '\n');
  appendFileSync(join(RUNS, 'spend.jsonl'), JSON.stringify({ at, script: 'tuning-evidence', label, costUsd: s.model }) + '\n');
  console.log(`spent: Valyu $${s.valyu.toFixed(4)}, model $${s.model.toFixed(4)}`);
}
