/* eslint-disable no-console -- a command-line script: its printed lines are counts, families, queries and costs */
// Clauses 2 and 3 of `docs/experiments/retrieval.md`, "the question read as clinical or not": the shipped retrieval (arm on),
// retrieval only, on the questions outside medicine, saved in the layout of `runs/w7` (run.json, result.json,
// valyu-calls.json, ledger.json). Prints, per run, the kind read, the families searched, any trials search, any query
// ending in "trial" or "trial results", the sources kept and the cost.
// Run from evals:
//   node --conditions=source experiments/retrieval/e23/run.ts <out dir> <label> <repeats> <ids, comma-separated>
//   ids: Q3, Q4, Q9 (tuning), Q12, Q13 (`runs/w7`), LK99 (the dev question q33).
// Money: each task runs under the product's $0.40 cap; the script stops before a run once $0.50 Valyu is spent (the item's cap is $0.60 in all).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAnthropicClient, createValyuClient } from '@research-service/providers';
import { commitGuard } from '../../../../scripts/commit-guard.mjs';
import { runRetrieval } from '../../../../packages/research/src/retrieval.ts';

const STOP_AT_VALYU_USD = 0.5;
const { label: commit } = commitGuard({ paths: ['packages/research/src', 'packages/shared/src', 'packages/providers/src', 'package.json', 'pnpm-lock.yaml', 'packages/research/package.json', 'evals/experiments/retrieval/e23/run.ts'] });

/** A key from the project's .env (outside the repo), never printed. */
function envKey(name: string): string {
  if (process.env[name]) return process.env[name]!;
  const text = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

/** The question texts, read as text from where each is kept (importing real-run.ts would start a run). */
function questionText(id: string): string {
  if (/^Q(3|4|9)$/.test(id)) {
    const realRun = readFileSync(new URL('../../../../packages/research/scripts/real-run.ts', import.meta.url), 'utf8');
    return new RegExp(`^\\s*${id}: '((?:[^'\\\\]|\\\\.)*)'`, 'm').exec(realRun)![1]!.replace(/\\'/g, "'");
  }
  if (id === 'Q12' || id === 'Q13') {
    const w7 = readFileSync(new URL('../w7/run.ts', import.meta.url), 'utf8');
    return new RegExp(`\\{ id: '${id}', question: '((?:[^'\\\\]|\\\\.)*)' \\}`).exec(w7)![1]!.replace(/\\'/g, "'");
  }
  if (id === 'LK99') {
    const raw = JSON.parse(readFileSync(new URL('../../../questions/questions.json', import.meta.url), 'utf8')) as { questions: { id: string; question: string }[] };
    return raw.questions.find((q) => q.id === 'q33')!.question;
  }
  throw new Error(`unknown question id ${id}`);
}

const [out, label, repeatsArg, idsArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!out || !label || !repeatsArg || !idsArg) throw new Error('usage: run.ts <out dir> <label> <repeats> <ids>');
const ids = idsArg.split(',');
const repeats = Number(repeatsArg);
const valyu = createValyuClient({ apiKey: envKey('VALYU_API_KEY') });
const model = createAnthropicClient({ apiKey: envKey('ANTHROPIC_API_KEY') });
let valyuUsd = 0;
let modelUsd = 0;
console.log(`At commit ${commit}; ${label}; ${repeats} repeat(s) of ${ids.join(', ')}.`);
for (let k = 1; k <= repeats; k++) {
  for (const id of ids) {
    if (valyuUsd > STOP_AT_VALYU_USD) {
      console.log(`stopped before ${id} r${k}: $${valyuUsd.toFixed(4)} Valyu spent`);
      break;
    }
    const question = questionText(id);
    const started = Date.now();
    const r = await runRetrieval(question, {}, { arm: 'on', valyu, model });
    const seconds = Math.round((Date.now() - started) / 1000);
    valyuUsd += r.costUsd.valyu;
    modelUsd += r.costUsd.model;
    const dir = join(out, `${label}-${id}-r${k}`);
    mkdirSync(dir, { recursive: true });
    const kind = (r as { questionKind?: { kind: string; by: string } }).questionKind;
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ question, arm: 'on', label, commit, seconds, questionKind: kind }, null, 1) + '\n');
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ sources: r.selection.sources, namedStudies: r.namedStudies }, null, 1) + '\n');
    const calls = r.searches.map((s) => ({ options: { includedSources: s.includedSources, searchType: s.family === 'web' ? 'web' : 'proprietary' }, results: s.resultCount ?? 0 }));
    writeFileSync(join(dir, 'valyu-calls.json'), JSON.stringify(calls, null, 1) + '\n');
    writeFileSync(join(dir, 'ledger.json'), JSON.stringify({ ...r, ledger: { ...r.ledger, steps: [...r.ledger.steps] } }) + '\n');
    const families = [...new Set(r.searches.map((s) => s.family))].join('/');
    const trials = r.searches.filter((s) => s.family === 'trials').length;
    const trialWords = r.searches.filter((s) => /\btrial( results)?$/i.test(s.query.trim())).map((s) => s.query);
    console.log(
      `${id} r${k}: kind ${kind ? `${kind.kind} (${kind.by})` : 'none'}; ${r.searches.length} searches (${families}), trials ${trials}; ` +
        `queries ending "trial": ${trialWords.length ? trialWords.map((q) => JSON.stringify(q)).join(', ') : 'none'}; ` +
        `${r.selection.sources.length} sources; ${seconds} s; Valyu $${r.costUsd.valyu.toFixed(4)}, model $${r.costUsd.model.toFixed(4)}`,
    );
  }
}
console.log(`spent: Valyu $${valyuUsd.toFixed(4)}, model $${modelUsd.toFixed(4)}`);
