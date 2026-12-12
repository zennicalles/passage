// Test helpers: the research package's committed Q2 search responses (real Valyu output) behind a fake client, a scripted model
// that plans those searches and names the two EMPEROR trials, and the question with its four landmark trials.
import { readFileSync } from 'node:fs';
import { createScriptedModel } from '@research-service/providers/testing';
import type { ModelRequest, ValyuClient, ValyuSearchResponse } from '@research-service/shared';
import type { Question } from '../questions/schema.ts';

const DIR = new URL('../../../packages/research/fixtures/valyu/', import.meta.url);
type Entry = { file: string; query: string; costUsd: number };
const index: Entry[] = JSON.parse(readFileSync(new URL('index.json', DIR), 'utf8'));
const FAMILY: Record<string, string> = { pubmed: 'papers', 'clinical-trials': 'trials', web: 'web' };

export function savedValyu(): ValyuClient & { queries: string[] } {
  const saved = new Map<string, ValyuSearchResponse>();
  for (const f of index) {
    const body = JSON.parse(readFileSync(new URL(f.file, DIR), 'utf8'));
    if (body.success) saved.set(f.query, { txId: body.tx_id ?? null, results: body.results ?? [], costUsd: f.costUsd, warnings: [], ms: 1, attempts: 1 });
  }
  const queries: string[] = [];
  return {
    queries,
    worstCaseUsd: (o) => o.maxNumResults * 0.01,
    async search(query) {
      queries.push(query);
      return structuredClone(saved.get(query) ?? { txId: 'tx-empty', results: [], costUsd: 0.001, warnings: [], ms: 1, attempts: 1 });
    },
  };
}

export const planned = index.filter((f) => f.file.startsWith('plan-Q2-'));
const r2 = index.filter((f) => f.file.startsWith('r2web-Q2-')).map((f) => f.query);
const plan = {
  subQuestions: planned.map((f) => ({ question: `Evidence from ${f.file}`, family: FAMILY[/plan-Q2-([a-z-]+?)(-\d)?\.json/.exec(f.file)![1]!], queries: [f.query] })),
  entities: [],
};

export function q2Model() {
  return createScriptedModel((request: ModelRequest) => {
    const body = JSON.parse(request.prompt);
    if (!('sources' in body) && !('passages' in body)) return { json: plan };
    const ps: { id: string; text: string }[] = body.passages ?? body.sources.flatMap((s: { passages: unknown[] }) => s.passages);
    const naming = (n: string) => ps.filter((p) => p.text.includes(n)).map((p) => p.id).slice(0, 2);
    return { json: { studies: [
      { name: 'EMPEROR-Preserved', passageIds: naming('EMPEROR-Preserved'), query: r2[0] },
      { name: 'EMPEROR-Reduced', passageIds: naming('EMPEROR-Reduced'), query: r2[1] },
    ] } };
  });
}

export const q2: Question = {
  id: 'Q2', kind: 'landmark',
  question: 'What did the phase 3 trials of SGLT2 inhibitors in heart failure show?',
  expected: [
    { study: 'DAPA-HF', ids: { nct: 'NCT03036124', doi: '10.1056/NEJMoa1911303' } },
    { study: 'EMPEROR-Reduced', ids: { nct: 'NCT03057977', doi: '10.1056/NEJMoa2022190' } },
    { study: 'DELIVER', ids: { nct: 'NCT03619213', doi: '10.1056/NEJMoa2206286' } },
    { study: 'EMPEROR-Preserved', ids: { nct: 'NCT03057951', doi: '10.1056/NEJMoa2107038' } },
  ],
} as Question;
