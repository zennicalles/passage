import { FAMILY_BY_DATASET, SourceFamily } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FAMILIES, FAMILY_SEARCH, FOLLOW_UP_SEARCH, ON_REQUEST_FAMILIES, searchOptions } from './families.ts';
import { KEEP_CHARS } from './parse.ts';

// Per-result prices read on Valyu's dataset catalogue (research round, 11 Dec), in dollars.
const PRICE: Record<string, number> = {
  'valyu/valyu-pubmed': 0.0003125,
  'valyu/valyu-arxiv': 0.0003125,
  'valyu/valyu-biorxiv': 0.0003125,
  'valyu/valyu-medrxiv': 0.0003125,
  'valyu/valyu-clinical-trials': 0.005,
  web: 0.000625,
  'valyu/valyu-patents': 0.008,
  'valyu/valyu-patents-epo': 0.008,
  'valyu/valyu-drug-labels': 0.003,
  'valyu/valyu-chembl': 0.003,
  'valyu/valyu-pubchem': 0.003,
};
const worstCase = (o: (typeof FAMILY_SEARCH)[SourceFamily]) =>
  o.maxNumResults * Math.max(...(o.includedSources ?? ['web']).map((s) => PRICE[s]!));

describe('FAMILY_SEARCH', () => {
  it.each(SourceFamily.options)('%s searches only datasets of its own family, with a response length', (family) => {
    const o = FAMILY_SEARCH[family];
    expect(typeof o.responseLength).toBe('number');
    expect(o.responseLength).toBeLessThanOrEqual(KEEP_CHARS[family]);
    expect(o.maxPrice).toBeUndefined();
    const datasets = o.includedSources ?? (o.searchType === 'web' ? ['web'] : []);
    expect(datasets.length).toBeGreaterThan(0);
    for (const d of datasets) expect(FAMILY_BY_DATASET[d]).toBe(family);
    if (datasets.length > 1) expect(o.scopePolicy).toBe('strict');
  });

  it('matches what Valyu itself demanded: 3 PubMed results need maxPrice 0.94, 10 web results 6.25', () => {
    expect(Math.ceil(worstCase({ ...FAMILY_SEARCH.papers, maxNumResults: 3 }) * 1000 * 100) / 100).toBe(0.94);
    expect(worstCase({ ...FAMILY_SEARCH.web, maxNumResults: 10 }) * 1000).toBeCloseTo(6.25, 10);
  });

  it('a default round 1 (2 papers, 1 trials, 2 web searches) plus 3 follow-ups stays under 5 cents', () => {
    const round1 = 2 * worstCase(FAMILY_SEARCH.papers) + worstCase(FAMILY_SEARCH.trials) + 2 * worstCase(FAMILY_SEARCH.web);
    const round2 = 3 * worstCase(FOLLOW_UP_SEARCH);
    expect(round1 + round2).toBeLessThan(0.05);
    expect(worstCase(FAMILY_SEARCH.trials)).toBe(0.015);
  });

  it('defaults and on-request families together cover every family once', () => {
    expect([...DEFAULT_FAMILIES, ...ON_REQUEST_FAMILIES].sort()).toEqual([...SourceFamily.options].sort());
  });
});

describe('searchOptions', () => {
  it('adds the task date range and never changes the shared settings', () => {
    const o = searchOptions(FAMILY_SEARCH.web, { from: '2020-01-01', to: '2024-12-31' });
    expect(o).toMatchObject({ startDate: '2020-01-01', endDate: '2024-12-31', searchType: 'web' });
    o.sourceBiases!['nejm.org'] = 0;
    expect(FAMILY_SEARCH.web).not.toHaveProperty('startDate');
    expect(FAMILY_SEARCH.web.sourceBiases!['nejm.org']).toBe(5);
  });

  it('leaves dates out when the task has none', () => {
    expect(searchOptions(FAMILY_SEARCH.papers)).toEqual(FAMILY_SEARCH.papers);
  });
});
