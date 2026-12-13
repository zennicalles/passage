/* eslint-disable no-console -- a command-line script: its printed lines are counts and costs */
// W7 evidence: the shipped retrieval (named-study search and title search on) once on two new tuning questions outside
// drug trials, saved in the layout the writer's replay reads (the same as evals/src/run/tuning-evidence.ts):
//   <out>/w7-<id>-A-r1/run.json, result.json, valyu-calls.json, ledger.json
// Run from evals:  node --conditions=source experiments/retrieval/w7/run.ts experiments/retrieval/w7
// The output holds publishers' text: experiments/retrieval/** is git-ignored except scripts.
// Money: each task runs under the product's $0.40 cap; the script stops before a question once $0.30 Valyu is spent.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import { runRetrieval } from '../../../../packages/research/src/retrieval.ts';

const QUESTIONS = [
  { id: 'Q12', question: 'What approaches to protecting lithium-metal anodes are claimed in recent patents, and what cycling performance do they report?' },
  { id: 'Q13', question: 'How much does speculative decoding speed up large language model inference, and does it change output quality, according to recent preprints?' },
];
const STOP_AT_VALYU_USD = 0.3;

/** A key from the project's .env (outside the repo), never printed. */
function envKey(name: string): string {
  if (process.env[name]) return process.env[name]!;
  const text = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

const out = process.argv[2];
if (!out) throw new Error('usage: run.ts <out dir>');
const valyu = createValyuClient({ apiKey: envKey('VALYU_API_KEY') });
const model = createAnthropicClient({ apiKey: envKey('ANTHROPIC_API_KEY') });
let valyuUsd = 0;
let modelUsd = 0;
for (const q of QUESTIONS) {
  if (valyuUsd > STOP_AT_VALYU_USD) {
    console.log(`stopped before ${q.id}: $${valyuUsd.toFixed(4)} Valyu spent`);
    break;
  }
  const started = Date.now();
  const r = await runRetrieval(q.question, {}, { arm: 'on', valyu, model });
  valyuUsd += r.costUsd.valyu;
  modelUsd += r.costUsd.model;
  const dir = join(out, `w7-${q.id}-A-r1`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'run.json'), JSON.stringify({ question: q.question, arm: 'on', label: 'w7' }, null, 1) + '\n');
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ sources: r.selection.sources, namedStudies: r.namedStudies }, null, 1) + '\n');
  const calls = r.searches.map((s) => ({ options: { includedSources: s.includedSources, searchType: s.family === 'web' ? 'web' : 'proprietary' }, results: s.resultCount ?? 0 }));
  writeFileSync(join(dir, 'valyu-calls.json'), JSON.stringify(calls, null, 1) + '\n');
  writeFileSync(join(dir, 'ledger.json'), JSON.stringify({ ...r, ledger: { ...r.ledger, steps: [...r.ledger.steps] } }) + '\n');
  const families = [...new Set(r.searches.map((s) => s.family))].join('/');
  console.log(`${q.id}  ${r.selection.sources.length} sources, ${r.searches.length} searches (${families}), ${Math.round((Date.now() - started) / 1000)} s, Valyu $${r.costUsd.valyu.toFixed(4)}, model $${r.costUsd.model.toFixed(4)}; named ${r.namedStudies.map((n) => `${n.name}:${n.status}`).join(', ') || 'none'}`);
}
console.log(`spent: Valyu $${valyuUsd.toFixed(4)}, model $${modelUsd.toFixed(4)}`);
