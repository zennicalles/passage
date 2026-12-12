import { describe, expect, it } from 'vitest';
import { identityOf, isStudy } from './identity.ts';

describe('identityOf', () => {
  it('reads a trial from its id and its registry url', () => {
    expect(identityOf({ id: 'NCT03887455', url: 'https://clinicaltrials.gov/study/NCT03887455' }).nct).toBe('NCT03887455');
  });
  it('reads PubMed ids from the url and the doi field', () => {
    const r = identityOf({ url: 'https://pubmed.ncbi.nlm.nih.gov/36449413', doi: '10.1056/NEJMoa2212948' });
    expect(r).toMatchObject({ pmid: '36449413', doi: '10.1056/nejmoa2212948' });
    expect(identityOf({ url: 'https://pubmed.ncbi.nlm.nih.gov/PMC11439431' })).toEqual({ pmcid: 'PMC11439431' });
  });
  it('reads a DOI from publisher urls, including the Lancet PII form', () => {
    expect(identityOf({ url: 'https://www.ovid.com/journals/nejm/fulltext/10.1056/nejmoa2212948' }).doi).toBe('10.1056/nejmoa2212948');
    expect(identityOf({ url: 'https://www.nejm.org/doi/full/10.1056/NEJMoa2206038' }).doi).toBe('10.1056/nejmoa2206038');
    expect(identityOf({ url: 'https://www.medrxiv.org/content/10.1101/2024.11.18.24317292v1.full' }).doi).toBe('10.1101/2024.11.18.24317292');
    expect(identityOf({ url: 'https://www.thelancet.com/journals/lancet/article/PIIS0140-6736(23)02511-4/fulltext' }).doi)
      .toBe('10.1016/s0140-6736(23)02511-4');
  });
  it('reads the DOI from Nature and CDC MMWR urls, which drop its prefix', () => {
    expect(identityOf({ url: 'https://www.nature.com/articles/s41560-019-0529-5' }).doi).toBe('10.1038/s41560-019-0529-5');
    expect(identityOf({ url: 'https://www.nature.com/articles/ncomms15684' }).doi).toBe('10.1038/ncomms15684');
    expect(identityOf({ url: 'https://www.cdc.gov/mmwr/volumes/73/wr/mm7345a4.htm' }).doi).toBe('10.15585/mmwr.mm7345a4');
    expect(identityOf({ url: 'https://www.nature.com/subjects/solar-cells' }).doi).toBeUndefined();
  });
  it('reads arXiv ids and patents', () => {
    expect(identityOf({ url: 'https://arxiv.org/abs/2307.12008v1' }).arxiv).toBe('2307.12008');
    expect(identityOf({ url: 'x', metadata: { patent_number: '8697359', country: 'US' } }).patent).toBe('US8697359');
    expect(identityOf({ url: 'https://patents.google.com/patent/US8697359B1/en' }).patent).toBe('US8697359');
  });
  it('ignores the text and the references of a result', () => {
    const review = { url: 'https://pubmed.ncbi.nlm.nih.gov/PMC13514512', doi: '10.3390/medicina62081446',
      content: 'SELECT trial 10.1056/NEJMoa2307563 NCT03574597', references: ['10.1056/NEJMoa2307563'] };
    expect(isStudy(identityOf(review), { nct: 'NCT03574597', doi: '10.1056/NEJMoa2307563' })).toBe(false);
  });
});

describe('isStudy', () => {
  it('matches on any one shared ID, case-insensitively for DOIs', () => {
    const expected = { nct: 'NCT03887455', doi: '10.1056/NEJMoa2212948', pmid: '36449413' };
    expect(isStudy({ doi: '10.1056/nejmoa2212948' }, expected)).toBe(true);
    expect(isStudy({ pmid: '36449413' }, expected)).toBe(true);
    expect(isStudy({ nct: 'NCT03887455' }, expected)).toBe(true);
    expect(isStudy({ nct: 'NCT01767311' }, expected)).toBe(false);
    expect(isStudy({}, expected)).toBe(false);
  });
});
