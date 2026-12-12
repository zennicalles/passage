import { describe, expect, it } from 'vitest';
import { buildPlanted, claimSentences, type SourcePassage } from './build.ts';
import { FAULT_TYPES } from './mutate.ts';

const passages: SourcePassage[] = Array.from({ length: 12 }, (_, i) => ({
  question: i < 6 ? 'Q2' : 'Q7',
  sourceId: `S${i}`,
  passageId: `P${i}`,
  text:
    `In the TRIAL-${i}A trial, the drug reduced the risk of the primary outcome by ${20 + i}% in adults with type 2 diabetes over ${2 + i} years. ` +
    `Use was associated with lower rates of hospital admission in patients with reduced ejection fraction across ${100 + i} sites. ` +
    `The difference was significant in women and in older adults who had been previously treated. ` +
    `These findings may improve care for people with mild disease in the coming decade, according to the TRIAL-${i}A investigators.`,
}));

describe('buildPlanted', () => {
  const opts = { set: 't', types: [...FAULT_TYPES], perType: 2, clean: 6 };
  const a = buildPlanted(passages, opts);

  it('meets every quota from these passages', () => {
    expect(a.shortfall).toEqual({});
    expect(a.pairs).toHaveLength(8 * 2 + 6);
  });
  it('is repeatable: the same seed gives the same set', () => {
    expect(buildPlanted(passages, opts)).toEqual(a);
  });
  it('keeps the truth out of the pairs and in the key, one key entry per pair', () => {
    for (const p of a.pairs) expect(Object.keys(p).sort()).toEqual(['id', 'passages', 'sentence']);
    expect(a.key.map((k) => k.id)).toEqual(a.pairs.map((p) => p.id));
  });
  it('clean sentences are in their passage; faulty ones are not, and differ from their base', () => {
    for (const [i, k] of a.key.entries()) {
      const pair = a.pairs[i]!;
      if (k.truth === 'supported') expect(pair.passages[0]!.text).toContain(pair.sentence);
      else {
        expect(pair.passages[0]!.text).not.toContain(pair.sentence);
        if (k.faultType === 'wrong_passage') expect(passages.find((p) => p.passageId === k.passageId)!.question).not.toBe(k.question);
        else expect(pair.sentence).not.toBe(k.baseSentence);
      }
    }
  });
  it('never uses a base sentence twice', () => {
    expect(new Set(a.key.map((k) => k.baseSentence)).size).toBe(a.key.length);
  });
});

describe('claimSentences', () => {
  it('keeps full claim sentences and drops tables, links and fragments', () => {
    const text = 'Short one. | col | col | values here and more words to pass length filter. See https://x.org for more details about this trial and its results. The trial enrolled 4744 patients with heart failure across many countries.';
    expect(claimSentences(text)).toEqual(['The trial enrolled 4744 patients with heart failure across many countries.']);
    expect(claimSentences('Squire, M.D., Stefano Taddei, M.D., and Faiez Zannad, M.D., were the investigators here. Participant with continuous enrolment above or equal to 12 months prior to the index date 6.')).toEqual([]);
  });
});
