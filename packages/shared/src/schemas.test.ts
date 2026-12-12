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
