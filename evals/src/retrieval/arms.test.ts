// The four arms end to end on real saved Valyu responses (research's committed Q2 fixtures), with a scripted model.
// Costs nothing; checks the arms' wiring, not the model's judgement.
import { readFileSync } from 'node:fs';
import { createScriptedModel } from '@research-service/providers/testing';
import type { ModelRequest, ValyuClient, ValyuSearchResponse } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import type { Question } from '../questions/schema.ts';
import { runQuestionArms } from './arms.ts';

const DIR = new URL('../../../packages/research/fixtures/valyu/', import.meta.url);
type Entry = { file: string; query: string; costUsd: number };
const index: Entry[] = JSON.parse(readFileSync(new URL('index.json', DIR), 'utf8'));
const FAMILY: Record<string, string> = { pubmed: 'papers', 'clinical-trials': 'trials', web: 'web' };

function savedValyu(): ValyuClient & { queries: string[] } {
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

const planned = index.filter((f) => f.file.startsWith('plan-Q2-'));
const r2 = index.filter((f) => f.file.startsWith('r2web-Q2-')).map((f) => f.query);
const plan = {
  subQuestions: planned.map((f) => ({ question: `Evidence from ${f.file}`, family: FAMILY[/plan-Q2-([a-z-]+?)(-\d)?\.json/.exec(f.file)![1]!], queries: [f.query] })),
  entities: [],
};

function model() {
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

const q2: Question = {
  id: 'Q2', kind: 'landmark',
  question: 'What did the phase 3 trials of SGLT2 inhibitors in heart failure show?',
  expected: [
    { study: 'DAPA-HF', ids: { nct: 'NCT03036124', doi: '10.1056/NEJMoa1911303' } },
    { study: 'EMPEROR-Reduced', ids: { nct: 'NCT03057977', doi: '10.1056/NEJMoa2022190' } },
    { study: 'DELIVER', ids: { nct: 'NCT03619213', doi: '10.1056/NEJMoa2206286' } },
    { study: 'EMPEROR-Preserved', ids: { nct: 'NCT03057951', doi: '10.1056/NEJMoa2107038' } },
  ],
} as Question;

describe('runQuestionArms on saved Q2 responses', () => {
  it('on replays off round 1, follows the named trials, and reports what only the follow-up found', async () => {
    const valyu = savedValyu();
    const r = await runQuestionArms(q2, { valyu, model: model(), unreachable: new Set() });
    expect(r.errors).toEqual({});
    const off = r.arms.off!, on = r.arms.on!, control = r.arms.control!;
    // The research round's own count on these responses: 2 of 4 after round 1, 4 of 4 after the follow-ups.
    expect([off.found.length, on.found.length]).toEqual([2, 4]);
    expect(r.arms.baseline!.found).toEqual([]); // the question as typed is not a saved query: the fake returns nothing
    for (const s of off.found) expect(on.found).toContain(s); // replaying round 1 means on can only add
    for (const f of r.foundOnlyByFollowUp) {
      expect(off.found).not.toContain(f.study);
      expect(f.namedIn).toContain(f.searchedFor);
    }
    expect(r.foundOnlyByFollowUp.map((f) => f.study).sort()).toEqual(on.found.filter((s) => !off.found.includes(s)).sort());
    expect(on.costUsd).toBeGreaterThan(off.costUsd);
    expect(control.costUsd).toBeGreaterThan(off.costUsd);
    // Round 1 ran live once (off); on and control replayed it.
    expect(valyu.queries.filter((q) => q === planned[0]!.query)).toHaveLength(1);
    expect(r.promptHashes).toBeDefined();
  });
});
