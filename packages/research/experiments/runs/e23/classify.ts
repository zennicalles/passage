/* eslint-disable no-console -- a command-line script: its printed lines are question ids, labels and costs */
// Clause 1 of `experiments/INDEX.md`, "the question read as clinical or not": the classifier on every tuning and dev
// question text, against the hand labels fixed in the rule before it ran. Model calls only, no Valyu.
// Also usable on other texts: pass a JSON file of [{ id, question }] and it prints each id's kind (no labels needed).
// Run from packages/research:  node --conditions=source experiments/runs/e23/classify.ts [questions.json]
import { readFileSync } from 'node:fs';
import { createAnthropicClient } from '@research-service/providers';
import { commitGuard } from '../../../../../scripts/commit-guard.mjs';
import { classifyText } from '../../../src/pipeline.ts';
import { PROMPT_HASHES } from '../../../src/prompts.ts';

const { label: commit } = commitGuard({ paths: ['packages/research/src', 'packages/shared/src', 'packages/providers/src', 'packages/research/experiments/runs/e23/classify.ts'] });

function envKey(name: string): string {
  if (process.env[name]) return process.env[name]!;
  const text = readFileSync(new URL('../../../../../../.env', import.meta.url), 'utf8');
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

/** The hand labels fixed in the rule before the classifier ran: these are non-clinical, every other text clinical. */
const NON_CLINICAL = new Set(['Q3', 'Q4', 'Q9', 'Q12', 'Q13', 'q33', 'q37', 'q38', 'q39']);

function tuningQuestions(): { id: string; question: string }[] {
  // Read as text: importing real-run.ts would start a run.
  const realRun = readFileSync(new URL('../../../scripts/real-run.ts', import.meta.url), 'utf8');
  const block = realRun.slice(realRun.indexOf('TUNING_QUESTIONS'), realRun.indexOf('};', realRun.indexOf('TUNING_QUESTIONS')));
  const out = [...block.matchAll(/^\s*(Q\d+): '((?:[^'\\]|\\.)*)'/gm)].map((m) => ({ id: m[1]!, question: m[2]!.replace(/\\'/g, "'") }));
  const w7 = readFileSync(new URL('../w7/run.ts', import.meta.url), 'utf8');
  for (const m of w7.matchAll(/\{ id: '(Q1[23])', question: '((?:[^'\\]|\\.)*)' \}/g)) out.push({ id: m[1]!, question: m[2]!.replace(/\\'/g, "'") });
  return out;
}

function devQuestions(): { id: string; question: string }[] {
  const raw = JSON.parse(readFileSync(new URL('../../../../../evals/questions/questions.json', import.meta.url), 'utf8')) as
    | { questions: { id: string; question: string }[] }
    | { id: string; question: string }[];
  const qs = Array.isArray(raw) ? raw : raw.questions;
  // The evaluation's saved split (evals/questions/split.json): dev questions only, never a held-out one.
  const { dev } = JSON.parse(readFileSync(new URL('../../../../../evals/questions/split.json', import.meta.url), 'utf8')) as { dev: string[] };
  return qs.filter((q) => dev.includes(q.id)).map((q) => ({ id: q.id, question: q.question }));
}

const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
const labelled = !file;
const questions = file ? (JSON.parse(readFileSync(file, 'utf8')) as { id: string; question: string }[]) : [...tuningQuestions(), ...devQuestions()];
const model = createAnthropicClient({ apiKey: envKey('ANTHROPIC_API_KEY') });

let usd = 0;
const wrong: string[] = [];
const counts = { clinical: 0, non_clinical: 0, fallback: 0 };
const kinds = new Map<string, string>();
for (const q of questions) {
  const r = await classifyText(model, q.question, new AbortController().signal);
  usd += r.costUsd;
  if (r.by === 'fallback') counts.fallback++;
  counts[r.kind]++;
  kinds.set(q.id, r.kind);
  const expected = labelled ? (NON_CLINICAL.has(q.id) ? 'non_clinical' : 'clinical') : undefined;
  if (expected === 'clinical' && r.kind !== 'clinical') wrong.push(q.id);
  console.log(`${q.id.padEnd(4)} ${r.kind.padEnd(12)} ${r.by.padEnd(8)}${expected ? ` hand ${expected}` : ''}`);
}
console.log(`\nAt commit ${commit}, prompt ${PROMPT_HASHES.questionKind}. ${questions.length} questions: clinical ${counts.clinical}, non_clinical ${counts.non_clinical} (fallback ${counts.fallback}).`);
if (labelled) {
  const nonClinical = questions.filter((q) => NON_CLINICAL.has(q.id));
  const agreed = nonClinical.filter((q) => kinds.get(q.id) === 'non_clinical').length;
  console.log(`Clause 1: hand-clinical texts read non_clinical: ${wrong.length ? wrong.join(', ') : 'none'} -> ${wrong.length ? 'FAIL' : 'PASS'}.`);
  console.log(`Hand non-clinical texts read non_clinical: ${agreed} of ${nonClinical.length} (reported, not a clause).`);
}
console.log(`spent: model $${usd.toFixed(4)}`);
