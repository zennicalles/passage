import { describe, expect, it } from 'vitest';
import type { PipelineContext } from '@research-service/shared';
import { noEvidenceReport } from './render.ts';
import { writeReport } from './write.ts';

const searches = [
  { family: 'papers' as const, status: 'empty' as const, resultCount: 0 },
  { family: 'trials' as const, status: 'empty' as const, resultCount: 0 },
  { family: 'web' as const, status: 'empty' as const, resultCount: 0 },
];
const base = { question: 'Does zorvanib cut events in ZEPHYR-3?', searches, searchedAt: '2026-12-13T10:00:00.000Z', notMentioned: ['zorvanib', 'ZEPHYR-3'] };

describe('noEvidenceReport: nothing found', () => {
  it('says every search came back empty, with the counts, and that nothing found is not "no"', () => {
    const r = noEvidenceReport(base);
    expect(r).toMatchObject({ outcome: 'no_evidence', sources: [], sentences: [], headings: [], report: { citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [] } });
    expect(r.report.markdown).toBe(
      'None of the 3 searches of PubMed, ClinicalTrials.gov and the web returned a result. This means the search found nothing, not that the answer is no. Check the spelling of the name.\n\n' +
        '*Searched on 13 December 2026: 3 searches of PubMed, ClinicalTrials.gov and the web.*\n',
    );
    expect(r.report.asOf).toMatchObject({ searches: 3, failedSearches: 0 });
    expect(r.report.asOf?.newestEvidence).toBeUndefined();
    expect(r.report.trialFlags).toBeUndefined();
  });

  it('names what no result mentions when results came back, and suggests the date range only when one was set', () => {
    const r = noEvidenceReport({ ...base, searches: [{ ...searches[0]!, status: 'done', resultCount: 214 }, ...searches.slice(1)], dateRange: { from: '2020-01-01' } });
    expect(r.report.markdown).toMatch(/^The 3 searches returned 214 results, and none of them mentions zorvanib or ZEPHYR-3\. This means the search found nothing, not that the answer is no\. Check the spelling of the name, or widen the date range\./);
  });

  it('lists the named studies whose own report was not found, in the section the web skips', () => {
    const r = noEvidenceReport({ ...base, namedStudies: [{ name: 'ZEPHYR-3', origin: 'plan', namedIn: [], status: 'not_found', searchIds: ['search-1-02'], sourceIds: [] }] });
    expect(r.report.markdown).toContain('## Gaps in the evidence\n\n### Named studies whose own report was not found\n\n');
    expect(r.report.markdown).toContain('- ZEPHYR-3: expected by the plan; its own report is not among the sources held (1 search by name).');
    expect(r.report.namedStudies?.[0]?.status).toBe('not_found');
  });

  it('when simulated, says so first and claims no search', () => {
    const r = noEvidenceReport({ question: 'q', searches: [], searchedAt: '2026-12-13T10:00:00.000Z', notMentioned: [], simulated: true });
    expect(r.report.markdown).toBe(
      'This is a simulated result: no search was run. A real task whose searches all run and keep nothing ends like this, with the searches counted and the reminder that finding nothing is not the answer "no".\n',
    );
    expect(r.report.asOf).toBeUndefined();
  });

  it('writeReport returns it with no writer call when retrieval found no evidence', async () => {
    const never = { generate: () => Promise.reject(new Error('the writer must not be called')), worstCaseUsd: () => 0 };
    const ctx = { options: {}, model: never } as unknown as PipelineContext;
    const records = searches.map((x, i) => ({ ...x, id: `search-1-0${i}`, round: 1 as const, query: 'q', includedSources: [] }));
    const r = await writeReport(ctx, { ...base, searches: records, sources: [], partial: false, noEvidence: true }, never as unknown as PipelineContext['model']);
    expect(r.outcome).toBe('no_evidence');
    expect(r.report.markdown).toMatch(/^None of the 3 searches/);
  });
});
