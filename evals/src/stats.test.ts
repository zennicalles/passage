import { describe, expect, it, vi } from 'vitest';

// Slowest evals tests take up to 1.5 s alone; a busy PC can make that several times longer. The 5 s default
// would make the deploy gate depend on machine speed, so this file allows 60 s (a hang still fails).
vi.setConfig({ testTimeout: 60_000 });
import { pairedCompare, signFlipP, t975, wilson } from './stats.ts';

describe('wilson', () => {
  it('matches values computed by hand from the formula', () => {
    const [lo, hi] = wilson(20, 100);
    expect(lo).toBeCloseTo(0.133, 3);
    expect(hi).toBeCloseTo(0.289, 3);
    expect(wilson(23, 25).map((x) => +x.toFixed(3))).toEqual([0.75, 0.978]);
    expect(wilson(475, 475)[0]).toBeCloseTo(0.992, 3);
  });
  it('stays inside 0..1 and is the whole interval when nothing was measured', () => {
    expect(wilson(0, 40)[0]).toBe(0);
    expect(wilson(0, 0)).toEqual([0, 1]);
  });
});

describe('signFlipP', () => {
  it('gives 2/64 when 6 of 6 questions move the same way', () => {
    expect(signFlipP([0.5, 0.5, 0.5, 0.5, 0.5, 0.5])).toBeCloseTo(2 / 64, 10);
  });
  it('ignores ties and returns 1 when nothing changed', () => {
    expect(signFlipP([0, 0, 0])).toBe(1);
    expect(signFlipP([1, 0, 0, 0, 0])).toBe(1);
  });
  it('is repeatable above 20 pairs, where it samples', () => {
    const d = Array.from({ length: 30 }, (_, i) => (i % 3 === 0 ? -0.1 : 0.2));
    expect(signFlipP(d)).toBe(signFlipP(d));
    expect(signFlipP(d)).toBeLessThan(0.05);
  });
});

describe('pairedCompare', () => {
  it('says b_higher only when the range excludes 0 and p < 0.05', () => {
    const a = [0, 0, 0, 0, 0, 0, 0.5, 1];
    const b = [0.5, 1, 0.5, 1, 0.5, 0.5, 1, 1];
    expect(pairedCompare(a, b).verdict).toBe('b_higher');
  });
  it('says cannot_tell for 5 of 5 improvements: too few to reach p < 0.05', () => {
    const r = pairedCompare([0, 0, 0, 0, 0], [1, 1, 1, 1, 1]);
    expect(r.p).toBeCloseTo(2 / 32, 10);
    expect(r.verdict).toBe('cannot_tell');
  });
  it('uses a wider t when the table falls between rows', () => {
    expect(t975(35)).toBe(2.042); // df 35 uses the df 30 value
  });
});
