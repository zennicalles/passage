import { describe, expect, it } from 'vitest';
import type { KeyEntry } from '../planted/build.ts';
import { costUsd, worstCaseUsd } from './batch.ts';
import { parseVerdict, quoteFound, type JudgeInput } from './judge.ts';
import { scorePlanted } from './score.ts';

const input: JudgeInput = { id: 'a', sentence: 'X fell.', passages: [{ id: 'P1', text: 'In the trial,  X fell by\n26%.' }] };

describe('judge output', () => {
  it('parses a valid verdict and rejects anything else', () => {
    expect(parseVerdict('{"label":"partly","quote":"x","reason":"r"}')).toEqual({ label: 'partly', quote: 'x', reason: 'r' });
    expect(parseVerdict('{"label":"maybe","quote":"","reason":""}')).toBeNull();
    expect(parseVerdict('not json')).toBeNull();
  });
  it('checks the quote against the passages, ignoring spacing and case', () => {
    expect(quoteFound({ label: 'supported', quote: 'x fell by 26%', reason: '' }, input)).toBe(true);
    expect(quoteFound({ label: 'supported', quote: 'X rose', reason: '' }, input)).toBe(false);
    expect(quoteFound({ label: 'not', quote: ' ', reason: '' }, input)).toBeNull();
  });
});

describe('cost', () => {
  it('prices a call from its usage at batch prices, and bounds a batch above any real call', () => {
    expect(costUsd('claude-sonnet-5-5', { input_tokens: 1000, output_tokens: 200 })).toBeCloseTo(0.002, 9);
    const worst = worstCaseUsd('claude-haiku-5-5', [input]);
    expect(worst).toBeGreaterThan(costUsd('claude-haiku-5-5', { input_tokens: 400, output_tokens: 1000 }));
    expect(() => worstCaseUsd('gpt', [input])).toThrow();
  });
});

describe('scorePlanted', () => {
  const key: KeyEntry[] = [
    { id: 'f1', truth: 'not_supported', faultType: 'changed_number', baseSentence: '', question: 'Q', passageId: 'P' },
    { id: 'f2', truth: 'not_supported', faultType: 'negated', baseSentence: '', question: 'Q', passageId: 'P' },
    { id: 'c1', truth: 'supported', faultType: null, baseSentence: '', question: 'Q', passageId: 'P' },
    { id: 'c2', truth: 'supported', faultType: null, baseSentence: '', question: 'Q', passageId: 'P' },
  ];
  const v = (label: 'supported' | 'partly' | 'not', found: boolean | null = true) => ({ label, quote: 'q', reason: '', quoteFound: found });
  it('counts partly as a flag, reports strict beside it, and counts unanswered and invented quotes', () => {
    const s = scorePlanted(key, new Map([['f1', v('partly')], ['f2', v('not')], ['c1', v('supported', false)], ['c2', null]]));
    expect([s.caught.k, s.caughtStrict.k, s.falseAlarms.k, s.unanswered, s.quotesNotFound]).toEqual([2, 1, 0, 1, 1]);
    expect(s.byType).toMatchObject({ changed_number: { k: 1, n: 1 }, negated: { k: 1, n: 1 } });
  });
});
