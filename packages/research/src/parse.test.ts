import { FAMILY_BY_DATASET, SourceCard } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { keysFromUrl, parseResult, STORED_CONTENT_BYTES, storedResponse, titleKey } from './parse.ts';
import { allResults, loadFixture } from './test-support/fixtures.ts';

const first = (file: string, pred: (id: string) => boolean = () => true) => {
  const r = (loadFixture(file).results ?? []).find((x) => pred(String(x.id)));
  if (!r) throw new Error(`no result in ${file}`);
  const p = parseResult(r);
  if (!p) throw new Error(`not parsed: ${file}`);
  return p;
};

describe('parseResult on every saved result', () => {
  const all = allResults();

  it('parses every result from a dataset in the table, and its card matches the schema', () => {
    const known = all.filter(({ result }) => FAMILY_BY_DATASET[String(result.source)]);
    expect(known.length).toBeGreaterThan(100);
    for (const { file, result } of known) {
      const p = parseResult(result);
      expect(p, file).toBeDefined();
      expect(() => SourceCard.parse(p!.card), `${file} ${String(result.id)}`).not.toThrow();
      expect(p!.text.length, `${file} ${String(result.id)} has text`).toBeGreaterThan(0);
      expect(p!.keys.length).toBeGreaterThan(0);
    }
  });

  it('returns nothing for datasets we do not search (WHO, Open Targets)', () => {
    const unknown = all.filter(({ result }) => !FAMILY_BY_DATASET[String(result.source)]);
    expect(new Set(unknown.map(({ result }) => result.source))).toEqual(
      new Set(['valyu/valyu-who-gho', 'valyu/valyu-open-targets']),
    );
    for (const { result } of unknown) expect(parseResult(result)).toBeUndefined();
  });
});

describe('trial cards', () => {
  it('a record cut at 3,000 characters keeps its early fields and is marked incomplete', () => {
    const p = first('e1-trials-Q1-clinical-trials.json', (id) => id === 'NCT03574597');
    expect(p.card).toMatchObject({ kind: 'trial', nctId: 'NCT03574597', acronym: 'SELECT', phase: 'PHASE3', incomplete: true });
    expect(p.card).toMatchObject({ conditions: 'Overweight, Obesity', enrollmentCount: 17604, enrollmentType: 'actual' });
    expect(p.card).not.toHaveProperty('interventions');
    expect(p.card).toHaveProperty('registryNote');
    expect(p.title).toBe('SELECT: Semaglutide Effects on Heart Disease and Stroke in Patients With Overweight or Obesity');
  });

  it('a record fetched at 12,000 characters is complete, with interventions and outcomes', () => {
    const p = first('r2trials-Q7-clinical-trials-2.json', (id) => id === 'NCT01663402');
    if (p.card.kind !== 'trial') throw new Error('not a trial card');
    expect(p.card.incomplete).toBeUndefined();
    expect(p.card.leadSponsor).toBe('Sanofi');
    expect(p.card.interventions?.[0]).toMatchObject({ type: 'DRUG', name: 'Alirocumab' });
    expect(typeof p.card.interventions?.[0]?.armGroupLabels).toBe('string');
    expect(p.card.primaryOutcomes?.[0]?.measure).toMatch(/Major Adverse Cardiovascular Event/);
    expect(p.text).toMatch(/^Title: A Randomized/);
    expect(p.text).toContain('Enrollment: 18924 actual');
    expect(p.text).toContain('Primary outcomes:\n- ');
  });

  it('a field Valyu fills with "N/A" is absent from the card and from the text', () => {
    const r = (loadFixture('r2trials-Q7-clinical-trials-2.json').results ?? []).find((x) => String(x.id) === 'NCT01663402')!;
    const content = JSON.parse(r.content as string) as Record<string, unknown>;
    const p = parseResult({ ...r, content: JSON.stringify({ ...content, acronym: 'N/A', results_first_posted: ' N/A ' }) })!;
    expect(p.card).not.toHaveProperty('acronym');
    expect(p.card).not.toHaveProperty('resultsFirstPosted');
    expect(p.text).not.toContain('N/A');
    expect(p.title).not.toMatch(/^N\/A/);
  });
});

describe('other cards', () => {
  it('US patent', () => {
    const p = first('e1-patents-Q4-patents.json', (id) => id === '11916186');
    expect(p.card).toEqual({
      kind: 'patent',
      patentNumber: '11916186',
      kindCode: 'B2',
      assignee: 'SOLIVIS INC.',
      filingDate: '2017-02-15',
      publishedDate: '2024-02-27',
      numberOfClaims: 11,
      ipc: 'H01M 10/00',
      country: 'US',
    });
    expect(p.keys[0]).toBe('patent:US11916186');
  });

  it('EPO patent', () => {
    const p = first('e1-epo-Q4-patents-epo.json', (id) => id === 'EP4439767A1');
    expect(p.card).toMatchObject({ kind: 'patent', patentNumber: 'EP4439767A1', kindCode: 'A1', country: 'EP', numberOfClaims: 10 });
    expect(p.card).not.toHaveProperty('assignee');
    expect(p.keys[0]).toBe('patent:EP4439767');
  });

  it('drug label', () => {
    const p = first('e1-labels-Q1-drug-labels.json', (id) => id.startsWith('dailymed-42bdd912'));
    expect(p.card).toMatchObject({ kind: 'drug_label', dailymedId: '42bdd912-2393-44c4-b7e0-47672ca28991', labelDate: '2026-07-31' });
    expect(p.text).toContain('RISK OF THYROID C-CELL TUMORS');
  });

  it('compounds get an other card and their structured content as text', () => {
    const p = first('e1-base-Q8-chembl+pubchem+web.json', (id) => id === 'CHEMBL941');
    expect(p.family).toBe('compounds');
    expect(p.card).toEqual({ kind: 'other', valyuId: 'CHEMBL941', reason: 'no_card' });
    expect(p.text).toContain('pref name: IMATINIB');
  });

  it('web page: domain, and the date is flagged unreliable', () => {
    const p = first('plan-Q1-web.json', (id) => id.includes('nejm.org'));
    expect(p.card).toEqual({ kind: 'web', domain: 'nejm.org', pageDate: '2026-10-08', pageDateUnreliable: true });
  });

  it('preprint: arXiv DOI given as a URL is cleaned and gives an arXiv key', () => {
    const p = first('c-scope-strict-Q9-arxiv+pubmed+biorxiv.json', (id) => id === '2506.00147:0');
    expect(p.card).toMatchObject({ kind: 'preprint', doi: '10.48550/arxiv.2506.00147' });
    expect(p.keys).toContain('arxiv:2506.00147');
  });

  it('paper: empty pmcid is absent, not ""', () => {
    const p = first('c-abstracts-Q1-pubmed.json', (id) => id.includes(':37952131:'));
    expect(p.card).toMatchObject({ kind: 'paper', pmid: '37952131', doi: '10.1056/NEJMoa2307563' });
    expect(p.card).not.toHaveProperty('pmcid');
  });
});

describe('merge keys from URLs', () => {
  it.each([
    ['https://www.nejm.org/doi/full/10.1056/NEJMoa2307563', 'doi:10.1056/nejmoa2307563'],
    ['https://pubmed.ncbi.nlm.nih.gov/37952131/', 'pmid:37952131'],
    ['https://pubmed.ncbi.nlm.nih.gov/PMC11439431', 'pmc:11439431'],
    ['https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11439431/', 'pmc:11439431'],
    ['https://clinicaltrials.gov/study/NCT03574597', 'nct:NCT03574597'],
    ['https://www.medrxiv.org/content/10.1101/2021.02.16.21251811v2.full', 'doi:10.1101/2021.02.16.21251811'],
    ['https://arxiv.org/abs/2506.00147v1', 'arxiv:2506.00147'],
    ['https://doi.org/10.1016/S0140-6736(22)01429-5', 'doi:10.1016/s0140-6736(22)01429-5'],
  ])('%s gives %s', (url, key) => {
    expect(keysFromUrl(url)).toContain(key);
  });

  it('keeps the query, so two Lancet PDFs are two sources; drops utm_ and the fragment', () => {
    const a = keysFromUrl('https://www.thelancet.com/action/showPdf?pii=S0140-6736%2825%2901111-1').at(-1);
    const b = keysFromUrl('https://www.thelancet.com/action/showPdf?pii=S0140-6736%2825%2902222-2').at(-1);
    expect(a).not.toBe(b);
    expect(keysFromUrl('https://www.nature.com/articles/x?utm_source=feed#sec1').at(-1)).toBe('url:nature.com/articles/x');
  });

  it('never takes an NCT number from a URL that is not the registry', () => {
    expect(keysFromUrl('https://example.org/news/NCT03574597-results')).not.toContain('nct:NCT03574597');
  });

  it('title keys drop site suffixes and ignore short generic titles', () => {
    expect(titleKey('Semaglutide and Cardiovascular Outcomes in Obesity without Diabetes - PubMed')).toBe(
      titleKey('Semaglutide and Cardiovascular Outcomes in Obesity without Diabetes.'),
    );
    expect(titleKey('Home | NEJM')).toBeUndefined();
  });

  it('drops markup from titles', () => {
    const r = allResults().find(({ result }) => String(result.title).includes('<i> PCSK9'))!.result;
    expect(parseResult(r)!.title).toBe('PCSK9 Variants in Familial Hypercholesterolemia: A Comprehensive Synopsis');
  });
});

describe('storedResponse', () => {
  it('shrinks structured content too large for a ledger entry, keeps every other field, and parses to the same text', () => {
    const assays = Array.from({ length: 6000 }, (_, i) => ({ aid: i, target: `kinase ${i}`, activity: 'active', value_nm: i * 1.5 }));
    const big = { source: 'valyu/valyu-pubchem', url: 'https://pubchem.ncbi.nlm.nih.gov/compound/5291', id: 'v1', title: 'Imatinib (CID 5291)', content: { cid: 5291, molecular_formula: 'C29H31N7O', bioactivity: assays } };
    const small = { source: 'valyu/valyu-pubmed', url: 'https://pubmed.ncbi.nlm.nih.gov/1', id: 'v2', title: 'A paper', doi: '10.1/x', pmid: '1', content: 'Short text.' };
    const response = { txId: 't', results: [big, small], costUsd: 0.01, warnings: [] };
    expect(JSON.stringify(response).length).toBeGreaterThan(400_000);
    const stored = storedResponse(response as never) as typeof response;
    expect(Buffer.byteLength(JSON.stringify(stored))).toBeLessThan(STORED_CONTENT_BYTES + 5_000);
    expect(stored.results[1]).toBe(small);
    const { content: _c, ...rest } = stored.results[0]!;
    const { content: _o, ...orig } = big;
    expect(rest).toEqual(orig);
    expect(parseResult(stored.results[0] as never)?.text).toBe(parseResult(big as never)?.text);
  });

  it('returns a response with nothing too large unchanged', () => {
    const response = { txId: null, results: [{ source: 'web', url: 'https://a.org', content: 'x'.repeat(30_000) }], costUsd: 0, warnings: [] };
    expect(storedResponse(response as never)).toBe(response);
  });

  it('counts bytes, not characters: long text of three-byte characters is cut to fit', () => {
    const response = { txId: null, results: [{ source: 'web', url: 'https://a.org', content: '\u03b1\u2192'.repeat(20_000) }], costUsd: 0, warnings: [] };
    const content = (storedResponse(response as never) as typeof response).results[0]!.content;
    expect(Buffer.byteLength(content)).toBeLessThanOrEqual(STORED_CONTENT_BYTES);
    expect(Buffer.byteLength(content)).toBeGreaterThan(STORED_CONTENT_BYTES - 10);
  });
});
