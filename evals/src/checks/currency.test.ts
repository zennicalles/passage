import { completedTask } from '@research-service/shared/fixtures';
import type { Source } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import type { ExpectedStudy } from '../questions/schema.ts';
import { newestEvidenceUsed, studyYears } from './currency.ts';

const base = completedTask.sources![0]!;
const source = (url: string, doi: string | null): Source => ({ ...structuredClone(base), url, doi } as Source);

const expected = [
  { study: 'DAPA-HF', ids: { doi: '10.1056/NEJMoa1911303' } },
  { study: 'EMPEROR-Preserved', ids: { doi: '10.1056/NEJMoa2107038' } },
  { study: 'DELIVER', ids: { doi: '10.1056/NEJMoa2206286' } },
] as ExpectedStudy[];

const years = studyYears([
  { question: 'Q2', study: 'DAPA-HF', kind: 'doi', title: 'Dapagliflozin in Patients with Heart Failure (New England Journal of Medicine, 2019)' },
  { question: 'Q2', study: 'EMPEROR-Preserved', kind: 'doi', title: 'Empagliflozin in Heart Failure (New England Journal of Medicine, 2021)' },
  { question: 'Q2', study: 'DELIVER', kind: 'doi', title: 'Dapagliflozin in Heart Failure (New England Journal of Medicine, 2022)' },
  { question: 'Q2', study: 'DELIVER', kind: 'nct', title: 'DELIVER | a registry title has no year' },
]).get('Q2');

describe('newestEvidenceUsed', () => {
  it('reads the year from the registry title of the study paper', () => {
    expect([...years!]).toEqual([['DAPA-HF', 2019], ['EMPEROR-Preserved', 2021], ['DELIVER', 2022]]);
  });
  it('fails a report that cites only older evidence (the Q2 case), and passes one that cites the newest', () => {
    const old = newestEvidenceUsed(expected, years, [source('https://doi.org/10.1056/NEJMoa1911303', '10.1056/NEJMoa1911303')]);
    expect(old).toMatchObject({ status: 'fail', newestYear: 2022, missedNewest: ['DELIVER'] });
    const current = newestEvidenceUsed(expected, years, [source('https://www.nejm.org/doi/full/10.1056/NEJMoa2206286', '10.1056/NEJMoa2206286')]);
    expect(current).toMatchObject({ status: 'pass', citedNewest: ['DELIVER'] });
  });
  it('is not measured when "newest" means nothing', () => {
    expect(newestEvidenceUsed(expected.slice(0, 1), years, []).status).toBe('not_measured');
    expect(newestEvidenceUsed(expected, undefined, []).status).toBe('not_measured');
  });
});
