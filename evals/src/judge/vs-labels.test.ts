import { describe, expect, it } from 'vitest';
import { compare, majority } from './vs-labels.ts';

describe('judge against readers', () => {
  it('takes the majority of three, and none without one', () => {
    expect(majority(['partly', 'supported', 'partly'])).toBe('partly');
    expect(majority(['partly', 'supported', 'not'])).toBeNull();
  });
  it('counts flips between runs, catches and false alarms against the readers', () => {
    const labels = new Map([['a', 'supported'], ['b', 'partly'], ['c', 'supported']]);
    const r1 = new Map([['a', 'supported'], ['b', 'partly'], ['c', 'partly']]);
    const r2 = new Map([['a', 'supported'], ['b', 'not'], ['c', 'supported']]);
    const r3 = new Map([['a', 'supported'], ['b', 'partly'], ['c', 'partly']]);
    const c = compare(labels, [r1, r2, r3]);
    expect(c.sentencesChangedBetweenRuns!.k).toBe(2);
    expect(c.readersFlaggedCaught.k).toBe(1);
    expect(c.falseAlarmsOnReaderSupported).toMatchObject({ k: 1, n: 2 });
    expect(c.disagreements).toEqual([{ id: 'c', readers: 'supported', judge: 'partly' }]);
  });
});
