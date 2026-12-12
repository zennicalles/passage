import { describe, expect, it } from 'vitest';
import { completedTask, exampleTasks, failedTask, queuedTask } from './fixtures.ts';
import {
  CARD_KIND_BY_FAMILY,
  CreateTaskRequest,
  ErrorBody,
  FAILURE_MESSAGES,
  FAMILY_BY_DATASET,
  FailedReason,
  ListTasksQuery,
  SourceFamily,
  TaskView,
} from './index.ts';

describe('fixtures', () => {
  it.each(Object.entries(exampleTasks))('%s parses as a TaskView', (_name, task) => {
    expect(TaskView.parse(task)).toEqual(task);
  });
});

describe('TaskView consistency checks', () => {
  it('rejects a completed task without a report', () => {
    const { report: _report, ...noReport } = completedTask;
    expect(TaskView.safeParse(noReport).success).toBe(false);
  });

  it('rejects a failed task whose error reason differs from its outcome', () => {
    const bad = { ...failedTask, error: { ...failedTask.error!, reason: 'timeout' as const } };
    expect(TaskView.safeParse(bad).success).toBe(false);
  });

  it('rejects a queued task that tells the client to stop polling', () => {
    expect(TaskView.safeParse({ ...queuedTask, pollAfterMs: 0 }).success).toBe(false);
  });

  it('rejects a completed outcome on a failed task', () => {
    expect(TaskView.safeParse({ ...failedTask, outcome: 'complete' }).success).toBe(false);
  });
});

describe('evidence data beside the report: tier, named studies, as-of, trial flags', () => {
  const report = completedTask.report!;
  const withReport = (extra: object) => ({ ...completedTask, report: { ...report, ...extra } });

  it('accepts a task without the new fields, and one with all of them', () => {
    expect(TaskView.safeParse(completedTask).success).toBe(true);
    const full = withReport({
      namedStudies: [
        { name: 'SELECT', origin: 'plan', title: 'Semaglutide and Cardiovascular Outcomes in Obesity without Diabetes', namedIn: [], status: 'found_cited', searchIds: ['search-1-02'], sourceIds: ['S1'] },
        { name: 'SUSTAIN-6', origin: 'follow_up', namedIn: ['P3'], status: 'not_searched', reason: 'already_held', searchIds: [], sourceIds: [] },
      ],
      asOf: { searchedAt: '2026-12-12T03:00:00.000Z', searches: 8, failedSearches: 1, datasets: ['valyu/valyu-pubmed'], newestEvidence: '2024-05' },
      trialFlags: [{ sentence: 'SELECT cut events by 20%.', sentenceIndex: 2, nctId: 'NCT03574597', passageIds: ['P7'] }],
    });
    expect(TaskView.safeParse(full).success).toBe(true);
    expect(TaskView.safeParse({ ...completedTask, sources: completedTask.sources!.map((s) => ({ ...s, tier: 'journal_paper' })) }).success).toBe(true);
  });

  it('lets a named study list related sources (reviews, commentary) apart from its own, never empty and never the same', () => {
    const study = { name: 'SELECT', origin: 'plan', namedIn: [], status: 'not_found', searchIds: ['search-2-00'], sourceIds: [] };
    expect(TaskView.safeParse(withReport({ namedStudies: [{ ...study, relatedSourceIds: ['S1', 'S2'] }] })).success).toBe(true);
    // Always one of the report's sources, so the page can link it.
    expect(TaskView.safeParse(withReport({ namedStudies: [{ ...study, relatedSourceIds: ['S9'] }] })).success).toBe(false);
    expect(TaskView.safeParse(withReport({ namedStudies: [{ ...study, relatedSourceIds: [] }] })).success).toBe(false);
    expect(TaskView.safeParse(withReport({ namedStudies: [{ ...study, relatedSourceIds: ['P4'] }] })).success).toBe(false);
    const own = { ...study, status: 'found_cited', sourceIds: ['S1'] };
    expect(TaskView.safeParse(withReport({ namedStudies: [{ ...own, relatedSourceIds: ['S2'] }] })).success).toBe(true);
    expect(TaskView.safeParse(withReport({ namedStudies: [{ ...own, relatedSourceIds: ['S1'] }] })).success).toBe(false);
    expect(TaskView.safeParse(withReport({ namedStudies: [{ ...study, relatedSourceIds: Array.from({ length: 11 }, () => 'S1') }] })).success).toBe(false);
  });

  it('marks a report written on a fallback (low effort, or the first answer kept), and nothing else', () => {
    expect(TaskView.safeParse(withReport({ writerFallback: 'effort_low' })).success).toBe(true);
    expect(TaskView.safeParse(withReport({ writerFallback: 'first_answer' })).success).toBe(true);
    expect(TaskView.safeParse(withReport({ writerFallback: 'effort_high' })).success).toBe(false);
  });

  it('lets a number flag say where else the number was found, or the trial name it belongs to, but not both', () => {
    const flag = { sentence: 'TRIUMPH-3 enrolled 1,200 patients.', sentenceIndex: 0, number: '3', passageIds: ['P1'] };
    expect(TaskView.safeParse(withReport({ numbersNotFound: [{ ...flag, name: 'TRIUMPH-3' }] })).success).toBe(true);
    expect(TaskView.safeParse(withReport({ numbersNotFound: [{ ...flag, foundIn: 'P4' }] })).success).toBe(true);
    expect(TaskView.safeParse(withReport({ numbersNotFound: [{ ...flag, foundIn: 'P4', name: 'TRIUMPH-3' }] })).success).toBe(false);
    expect(TaskView.safeParse(withReport({ numbersNotFound: [{ ...flag, foundIn: 'the methods section' }] })).success).toBe(false);
  });

  it('keeps a date as precise as its source gave it, and no more', () => {
    for (const newestEvidence of ['2024', '2024-05', '2024-05-21']) {
      expect(TaskView.safeParse(withReport({ asOf: { searchedAt: '2026-12-12T03:00:00.000Z', searches: 1, failedSearches: 0, datasets: [], newestEvidence } })).success).toBe(true);
    }
    expect(TaskView.safeParse(withReport({ asOf: { searchedAt: '2026-12-12T03:00:00.000Z', searches: 1, failedSearches: 0, datasets: [], newestEvidence: 'May 2024' } })).success).toBe(false);
  });

  it('refuses an unknown tier or status, a bad NCT id, and more than 8 named studies', () => {
    expect(TaskView.safeParse({ ...completedTask, sources: completedTask.sources!.map((s) => ({ ...s, tier: 'peer_reviewed' })) }).success).toBe(false);
    const study = { name: 'X', origin: 'plan', namedIn: [], status: 'found', searchIds: [], sourceIds: [] };
    expect(TaskView.safeParse(withReport({ namedStudies: [study] })).success).toBe(false);
    expect(TaskView.safeParse(withReport({ trialFlags: [{ sentence: 's', sentenceIndex: 0, nctId: 'NCT123', passageIds: [] }] })).success).toBe(false);
    const ok = { ...study, status: 'not_found' };
    expect(TaskView.safeParse(withReport({ namedStudies: Array(9).fill(ok) })).success).toBe(false);
  });
});

describe('CreateTaskRequest', () => {
  it('trims the question and accepts the options', () => {
    const parsed = CreateTaskRequest.parse({
      question: '  What is known about lecanemab and amyloid-related imaging abnormalities?  ',
      options: { dateRange: { from: '2020-01-01', to: '2026-12-01' }, sourceFamilies: ['trials'], simulateFailure: 'timeout' },
    });
    expect(parsed.question.startsWith('What')).toBe(true);
  });

  it.each([
    ['a question that is too short', { question: 'why?' }],
    ['a date range backwards', { question: 'A long enough question here', options: { dateRange: { from: '2025-01-01', to: '2020-01-01' } } }],
    ['a date not in YYYY-MM-DD', { question: 'A long enough question here', options: { dateRange: { from: '1/1/2020' } } }],
    ['an unknown family', { question: 'A long enough question here', options: { sourceFamilies: ['blogs'] } }],
    ['a failure that cannot be simulated', { question: 'A long enough question here', options: { simulateFailure: 'internal' } }],
  ])('rejects %s', (_name, body) => {
    expect(CreateTaskRequest.safeParse(body).success).toBe(false);
  });
});

describe('ListTasksQuery', () => {
  it('splits ids and caps them at 20', () => {
    expect(ListTasksQuery.parse({ ids: 'a,b' }).ids).toEqual(['a', 'b']);
    const many = Array.from({ length: 21 }, (_, i) => `t${i}`).join(',');
    expect(ListTasksQuery.safeParse({ ids: many }).success).toBe(false);
  });

  it('defaults the page size to 20', () => {
    expect(ListTasksQuery.parse({}).limit).toBe(20);
  });
});

describe('tables', () => {
  it('maps every dataset to a family that has a card kind', () => {
    for (const family of Object.values(FAMILY_BY_DATASET)) {
      expect(CARD_KIND_BY_FAMILY[SourceFamily.parse(family)]).toBeDefined();
    }
  });

  it('has a user message for every failure reason', () => {
    for (const reason of FailedReason.options) expect(FAILURE_MESSAGES[reason].message.length).toBeGreaterThan(20);
  });

  it('parses an error body', () => {
    expect(ErrorBody.parse({ error: { code: 'daily_cap_reached', message: 'x', retryAfterSeconds: 3600 } })).toBeTruthy();
  });
});
