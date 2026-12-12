import { describe, expect, it } from 'vitest';
import { citedPassageIds, requestSettings } from './example-output.ts';

describe('example output', () => {
  it('reads the cited passages from the report links, not from bare mentions', () => {
    expect([...citedPassageIds('A [P3](https://x.org) and [P12](https://y.org); P7 is named, not linked.')]).toEqual(['P3', 'P12']);
  });
  it('gives a round-one search its family settings plus the date range, and a follow-up search the web settings', () => {
    expect(requestSettings({ round: 1, family: 'trials' })).toMatchObject({ includedSources: ['valyu/valyu-clinical-trials'], maxNumResults: 3, responseLength: 12000 });
    expect(requestSettings({ round: 1, family: 'papers' }, { from: '2020-01-01' })).toMatchObject({ includeAbstracts: true, startDate: '2020-01-01' });
    expect(requestSettings({ round: 2, family: 'papers' })).toMatchObject({ searchType: 'web', maxNumResults: 3 });
  });
});
