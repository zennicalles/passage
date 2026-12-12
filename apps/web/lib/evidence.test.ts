import { describe, expect, it } from 'vitest';
import { SOURCES } from '../fake-backend/fixtures.ts';
import { formatPhase, formatRegistryValue, identifierLinks, indexPassages, neighbours, patentKind, shortAuthors } from './evidence';

describe('evidence helpers', () => {
  it('finds every passage and its source, and the passages around it', () => {
    const index = indexPassages(SOURCES);
    const hit = index.get('P2')!;
    expect(hit.source.id).toBe('S1');
    expect(neighbours(hit)).toMatchObject({ before: { id: 'P1' }, after: { id: 'P3' } });
    expect(neighbours(index.get('P1')!).before).toBeUndefined();
    expect(index.get('P999')).toBeUndefined();
  });

  it('builds links only from identifiers the source gave', () => {
    expect(identifierLinks({ kind: 'paper', doi: '10.1/x', pmid: '123' }).map((l) => l.url))
      .toEqual(['https://doi.org/10.1/x', 'https://pubmed.ncbi.nlm.nih.gov/123/']);
    expect(identifierLinks({ kind: 'paper' })).toEqual([]);
    expect(identifierLinks({ kind: 'trial', nctId: 'NCT01234567' })[0]!.url).toBe('https://clinicaltrials.gov/study/NCT01234567');
    expect(identifierLinks({ kind: 'trial', nctId: 'not-an-nct' })).toEqual([]);
  });

  it('writes registry values in plain words', () => {
    expect(formatPhase('PHASE3')).toBe('Phase 3');
    expect(formatPhase('PHASE2, PHASE3')).toBe('Phase 2, Phase 3');
    expect(formatPhase('NA')).toBe('Not applicable');
    expect(formatPhase('EARLY_PHASE1')).toBe('Early phase 1');
    expect(formatRegistryValue('ACTIVE_NOT_RECRUITING')).toBe('Active, not recruiting');
    expect(formatRegistryValue('COMPLETED')).toBe('Completed');
    expect(patentKind('B2')).toBe('Granted (B2)');
    expect(patentKind('A1')).toBe('Application (A1)');
    expect(shortAuthors(['A', 'B', 'C', 'D'])).toBe('A, B, C et al.');
  });
});
