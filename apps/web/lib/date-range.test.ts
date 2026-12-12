import { describe, expect, it } from 'vitest';
import { describeRange, rangeFromYears } from './date-range';

describe('date range', () => {
  it('turns typed years into whole-year ISO days, blank meaning any time', () => {
    expect(rangeFromYears('2021', '', 2026)).toEqual({ ok: true, value: { from: '2021-01-01' } });
    expect(rangeFromYears('', '2019', 2026)).toEqual({ ok: true, value: { to: '2019-12-31' } });
    expect(rangeFromYears('2015', '2020', 2026)).toEqual({ ok: true, value: { from: '2015-01-01', to: '2020-12-31' } });
    expect(rangeFromYears(' ', '', 2026)).toEqual({ ok: true });
  });
  it('refuses a reversed range, a future year and nonsense, saying why', () => {
    expect(rangeFromYears('2022', '2020', 2026)).toEqual({ ok: false, message: 'The first year must not be after the last.' });
    expect(rangeFromYears('2030', '', 2026).ok).toBe(false);
    expect(rangeFromYears('20x1', '', 2026).ok).toBe(false);
  });
  it('describes a range in plain words', () => {
    expect(describeRange({ from: '2021-01-01' })).toBe('Evidence from 2021 on');
    expect(describeRange({ to: '2019-12-31' })).toBe('Evidence up to 2019');
    expect(describeRange({ from: '2015-01-01', to: '2020-12-31' })).toBe('Evidence from 2015 to 2020');
    expect(describeRange(undefined)).toBeUndefined();
  });
});
