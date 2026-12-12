import { describe, expect, it } from 'vitest';
import { recall, resultsOfSource, studiesFound } from './score.ts';

const clarity = { study: 'Clarity AD', ids: { nct: 'NCT03887455', doi: '10.1056/NEJMoa2212948', pmid: '36449413' } };
const trailblazer = { study: 'TRAILBLAZER-ALZ 2', ids: { nct: 'NCT04437511' } };

describe('studiesFound', () => {
  it('counts a study once, under any of its identities', () => {
    const results = [
      { url: 'https://pubmed.ncbi.nlm.nih.gov/36449413' },
      { url: 'https://clinicaltrials.gov/study/NCT03887455', id: 'NCT03887455' },
    ];
    expect(studiesFound([clarity, trailblazer], results)).toEqual({ found: ['Clarity AD'], missed: ['TRAILBLAZER-ALZ 2'] });
  });
});

describe('recall', () => {
  it('leaves unreachable studies out of the denominator', () => {
    const r = recall([clarity, trailblazer], [{ id: 'NCT03887455' }], new Set(['TRAILBLAZER-ALZ 2']));
    expect(r).toMatchObject({ total: 1, recall: 1 });
  });
  it('is NaN when nothing is expected (no_answer questions are scored elsewhere)', () => {
    expect(recall([], []).recall).toBeNaN();
  });
});

describe('resultsOfSource', () => {
  it('reads every link of a merged source', () => {
    const source = {
      url: 'https://clinicaltrials.gov/study/NCT03887455', valyuId: 'NCT03887455',
      card: { kind: 'trial', nctId: 'NCT03887455' },
      links: [{ url: 'https://www.nejm.org/doi/full/10.1056/NEJMoa2212948', source: 'web' }],
    } as never;
    expect(studiesFound([{ study: 'x', ids: { doi: '10.1056/NEJMoa2212948' } }], resultsOfSource(source)).found).toEqual(['x']);
  });
});
