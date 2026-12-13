import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { countW11, rowOf, W11_CODE, W11_DIR, type Slim } from './w11.ts';

const passage = (id: string, p: Partial<Slim['sources'][0]['passages'][0]> = {}) => ({ id, obs: null, randomised: false, meta: false, ...p });

describe('the randomised-evidence rule test, recounted from its slim copies', () => {
  it('recounts runs/w11/code.json exactly', () => {
    expect(countW11()).toEqual(JSON.parse(readFileSync(W11_CODE, 'utf8')));
  });

  it('holds 20 reports and no passage or sentence text', () => {
    const folders = readdirSync(W11_DIR);
    expect(folders).toHaveLength(20);
    for (const d of folders) {
      const s = JSON.parse(readFileSync(join(W11_DIR, d, 'slim.json'), 'utf8')) as Slim;
      expect(Object.keys(s).sort()).toEqual(['calls', 'flags', 'sentences', 'sources']);
      for (const src of s.sources) for (const p of src.passages) expect(Object.keys(p).sort()).toEqual(['id', 'meta', 'obs', 'randomised']);
      for (const x of s.sentences) expect(Object.keys(x).sort()).toEqual(['chars', 'passageIds', 'section']);
    }
  });

  it('counts an observational answer sentence beside a randomised one, and a pooled meta-analysis cited in the answer', () => {
    const s: Slim = {
      sources: [
        { id: 'S1', tier: 'trial_linked_paper', passages: [passage('P1')] },
        { id: 'S2', tier: 'journal_paper', passages: [passage('P2', { obs: 'cohort', meta: true, randomised: true })] },
      ],
      sentences: [
        { section: 0, passageIds: ['P1'], chars: 40 },
        { section: 0, passageIds: ['P2'], chars: 60 },
        { section: 3, passageIds: ['P2'], chars: 50 },
      ],
      calls: [{ outputTokens: 4000, maxOutputTokens: 4000 }, { outputTokens: 900, maxOutputTokens: 4000 }],
      flags: [{ name: false, foundIn: false }, { name: true, foundIn: false }],
    };
    expect(rowOf(s)).toEqual({ count: 1, observational: 1, randomised: 1, reAsked: true, firstCutOff: true, neither: 1, answerChars: 100, pooledMetaInAnswer: true });
  });

  it('counts nothing when no answer sentence is randomised, and nothing outside the answer', () => {
    const s: Slim = {
      sources: [{ id: 'S2', tier: 'journal_paper', passages: [passage('P2', { obs: 'cohort', meta: true })] }],
      sentences: [{ section: 0, passageIds: ['P2'], chars: 10 }, { section: 2, passageIds: ['P2'], chars: 10 }],
      calls: [{ outputTokens: 10, maxOutputTokens: 4000 }],
      flags: [],
    };
    expect(rowOf(s)).toMatchObject({ count: 0, observational: 1, randomised: 0, reAsked: false, firstCutOff: false, answerChars: 10, pooledMetaInAnswer: true });
  });
});
