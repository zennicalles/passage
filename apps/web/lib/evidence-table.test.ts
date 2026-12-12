import { TaskView } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import pcsk9 from '../fake-backend/examples/pcsk9.json';
import { citationsPerSentence, evidenceRows, reportSentences, shortDate, trialName, trialResults } from './evidence-table';

const real = TaskView.parse(pcsk9);
const trial = (over: Record<string, unknown>) => ({ kind: 'trial' as const, nctId: 'NCT00000001', phase: 'PHASE3', ...over });

describe('evidence table facts', () => {
  it('splits the report into sentences, ignoring headings and the Sources list', () => {
    const md = '## A\n\nOne claim [P1](https://x.org). Two claims [P2](https://x.org), [P3](https://x.org).\n\n## Sources\n\nS1. [t](https://x.org) [P9](https://x.org)';
    expect(reportSentences(md)).toHaveLength(2);
    expect(citationsPerSentence(md)).toEqual([['P1'], ['P2', 'P3']]);
  });

  it('on the real PCSK9 report: one row per cited source, trials before papers, sentence counts that add up', () => {
    const rows = evidenceRows(real);
    expect(rows.map((r) => r.source.id).sort()).toEqual(['S1', 'S2', 'S21', 'S22', 'S24', 'S8', 'S9'].sort());
    expect(rows[0]!.source.card.kind).toBe('trial');
    expect(rows[0]).toMatchObject({ name: 'ODYSSEY Outcomes', detail: 'NCT01663402', phase: 'Phase 3', size: '18,924', status: 'Completed', results: { kind: 'posted', date: '2019-03-18' } });
    const papers = rows.filter((r) => r.source.card.kind === 'paper').map((r) => r.source.id);
    expect(papers).toEqual(['S9', 'S2', 'S1']); // newest first
    expect(rows.every((r) => r.citedIn >= 1 && r.passageIds.length >= 1)).toBe(true);
  });

  it('says "no results posted" only when the record shows it, counting months to the report, not to today', () => {
    const asOf = new Date('2026-12-12T00:00:00Z');
    expect(trialResults(trial({ overallStatus: 'COMPLETED', completionDate: '2024-04-30' }), asOf)).toEqual({ kind: 'none', monthsSinceCompletion: 32 });
    expect(trialResults(trial({ overallStatus: 'COMPLETED', resultsFirstPosted: '2025-01-02' }), asOf)).toEqual({ kind: 'posted', date: '2025-01-02' });
    expect(trialResults(trial({ overallStatus: 'RECRUITING', completionDate: '2030-01' }), asOf)).toEqual({ kind: 'not_due' });
    // no phase: the record may have been cut before the results field, so we cannot say
    expect(trialResults(trial({ overallStatus: 'COMPLETED', phase: undefined }), asOf)).toEqual({ kind: 'unknown' });
  });

  it('formats dates and trial names from what the registry gives', () => {
    expect(shortDate('2016-11-11')).toBe('Nov 2016');
    expect(shortDate('2030-04')).toBe('Apr 2030');
    expect(shortDate('2026')).toBe('2026');
    expect(shortDate(undefined)).toBeUndefined();
    const s20 = real.sources!.find((s) => s.id === 'S20')!;
    expect(trialName(s20)).toBe('FOURIER');
  });
});
