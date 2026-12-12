import { describe, expect, it } from 'vitest';
import { agreement, cohenKappa, settle } from './agree.ts';

type L = 'supported' | 'partly' | 'not';

describe('cohenKappa', () => {
  it('is 1 for perfect agreement and 0 when agreement is what chance gives', () => {
    expect(cohenKappa(['supported', 'not', 'partly'], ['supported', 'not', 'partly'])).toBe(1);
    // Each reader says supported half the time, independently: observed 0.5, expected 0.5.
    expect(cohenKappa(['supported', 'supported', 'not', 'not'], ['supported', 'not', 'supported', 'not'])).toBeCloseTo(0, 9);
  });
  it('matches a hand-worked case', () => {
    // 10 items: both supported 6, both not 2, a supported / b not 1, a not / b supported 1.
    const a: L[] = [...Array(6).fill('supported'), 'not', 'not', 'supported', 'not'];
    const b: L[] = [...Array(6).fill('supported'), 'not', 'not', 'not', 'supported'];
    // observed 0.8; expected 0.7*0.7 + 0.3*0.3 = 0.58; kappa = 0.22 / 0.42
    expect(cohenKappa(a, b)).toBeCloseTo(0.22 / 0.42, 9);
  });
});

describe('agreement and settle', () => {
  const a = new Map<string, L | null>([['1', 'supported'], ['2', 'not'], ['3', 'partly'], ['4', null]]);
  const b = new Map<string, L | null>([['1', 'supported'], ['2', 'supported'], ['3', 'partly'], ['4', 'not']]);
  it('lists splits for a third reader and unanswered sentences separately', () => {
    const r = agreement(a, b);
    expect([r.n, r.agree, r.splits, r.unanswered]).toEqual([3, 2, ['2'], ['4']]);
    expect(r.kappa.range[0]).toBeLessThanOrEqual(r.kappa.value);
  });
  it('settles a split by the third reader and keeps agreed labels', () => {
    const s = settle(a, b, new Map([['2', 'not'], ['4', 'partly']]));
    expect([...s]).toEqual([['1', 'supported'], ['2', 'not'], ['3', 'partly'], ['4', 'partly']]);
  });
});
