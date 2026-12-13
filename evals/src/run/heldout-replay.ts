/* eslint-disable no-console -- a command-line script: it prints one count line */
// Replays the held-out run's saved planner answers through today's retrieval code, with a scripted model and empty
// searches (no paid call), and writes a hash of round 1's search list for each question and setting. Run at two
// commits and compare the hashes: equal hashes mean byte-identical queries, families and sources. The planner answer is
// rebuilt from each run ledger's plan, with its saved study titles; the question kind, where the code asks for one, is
// answered "clinical". The ledgers hold sources' passages, so they are not in the repository.
// Usage (from app/): node --conditions=source evals/src/run/heldout-replay.ts --ledgers <dir> --out <file.json>
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { valyuWorstCaseUsd } from '@research-service/providers';
import { createScriptedModel } from '@research-service/providers/testing';
import type { ModelRequest, ValyuClient } from '@research-service/shared';
import { runRetrieval } from '@research-service/research/evals';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0 || !process.argv[i + 1]) throw new Error(`--${name} is required`);
  return process.argv[i + 1]!;
};
type Setting = 'off' | 'control' | 'on';
const has = (r: ModelRequest, word: string) => JSON.stringify(r.responseSchema ?? {}).includes(word);
const emptyValyu: ValyuClient = {
  worstCaseUsd: valyuWorstCaseUsd,
  async search() {
    return { txId: 'empty', results: [], costUsd: 0, warnings: [], ms: 0, attempts: 1 };
  },
};

interface Ledger {
  plan: {
    items: { id: string; question: string; family: string }[];
    searches: { subQuestionId: string; family: string; query: string }[];
    entities?: { name: string; synonyms?: string[] }[];
    studies?: { name: string; query: string; title?: string }[];
  };
}

/** The planner's answer as its schema has it: sub-questions with their own queries, entities, expected studies. */
export function plannerText(plan: Ledger['plan']): string {
  return JSON.stringify({
    subQuestions: plan.items.map((it) => ({
      question: it.question,
      family: it.family,
      // A search code added for a missing family carries another family than its sub-question: not the planner's.
      queries: plan.searches.filter((s) => s.subQuestionId === it.id && s.family === it.family).map((s) => s.query),
    })),
    entities: plan.entities ?? [],
    expectedStudies: (plan.studies ?? []).map((s) => ({ name: s.name, query: s.query })),
  });
}

/** Round 1's searches, in order, as "family | query | sources", for one saved plan and setting. */
export async function replay(question: string, plan: Ledger['plan'], setting: Setting): Promise<{ list: string[]; kindCalls: number }> {
  const text = plannerText(plan);
  const titles = new Map((plan.studies ?? []).filter((s) => s.title).map((s) => [s.name, s.title!]));
  let kindCalls = 0;
  const model = createScriptedModel((request) => {
    if (has(request, 'non_clinical')) return kindCalls++, { json: { kind: 'clinical' } };
    if (has(request, 'subQuestions')) return { text };
    if (has(request, 'titles')) {
      const { studies } = JSON.parse(request.prompt) as { studies: string[] };
      return { json: { titles: studies.filter((n) => titles.has(n)).map((name) => ({ name, title: titles.get(name)! })) } };
    }
    throw new Error('unexpected model call in a replay');
  });
  const run = await runRetrieval(question, {}, { arm: setting, valyu: emptyValyu, model, clock: { now: () => Date.now(), sleep: async () => {} } });
  return { list: run.searches.map((s) => `${s.family} | ${s.query} | ${s.includedSources.join(',')}`), kindCalls };
}

if (process.argv[1]?.endsWith('heldout-replay.ts')) {
  const dir = arg('ledgers');
  const raw = JSON.parse(readFileSync(new URL('../../questions/questions.json', import.meta.url), 'utf8')) as { questions: { id: string; question: string }[] } | { id: string; question: string }[];
  const texts = new Map((Array.isArray(raw) ? raw : raw.questions).map((q) => [q.id, q.question]));
  const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).trim();
  const hashes: Record<string, Partial<Record<Setting, string>>> = {};
  let searches = 0;
  let kindCalls = 0;
  for (const f of readdirSync(dir).filter((n) => /^q\d+\.(off|control|on)\.r1\.json$/.test(n)).sort()) {
    const [id, setting] = f.split('.') as [string, Setting];
    const ledger = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Ledger;
    const r = await replay(texts.get(id)!, ledger.plan, setting);
    searches += r.list.length;
    kindCalls += r.kindCalls;
    (hashes[id] ??= {})[setting] = createHash('sha256').update(r.list.join('\n')).digest('hex').slice(0, 16);
  }
  writeFileSync(arg('out'), JSON.stringify({ commit, searches, kindCalls, hashes }, null, 1) + '\n');
  console.log(`at ${commit}: ${Object.keys(hashes).length} questions, ${searches} round-1 searches, ${kindCalls} kind calls`);
}
