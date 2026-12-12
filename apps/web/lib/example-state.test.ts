import { describe, expect, it } from 'vitest';
import type { TaskSummary } from './contract';
import { duration, orderExamples } from './example-state';

const t = (over: Partial<TaskSummary>): TaskSummary => ({
  id: 'x', status: 'completed', question: 'q', createdAt: '2026-12-12T10:00:00Z', version: 1, costUsd: 0.1, ...over,
});

describe('example states', () => {
  it('names each finished task by how it ended, in the order a reviewer should meet them, and drops unfinished ones', () => {
    const tasks = [
      t({ id: 'f', status: 'failed', outcome: 'provider_error', simulated: true }),
      t({ id: 'n', status: 'completed', outcome: 'no_evidence' }),
      t({ id: 'old', status: 'failed', outcome: 'no_sources' }), // stored before nothing-found became a completed result
      t({ id: 'r', status: 'running' }),
      t({ id: 'p', outcome: 'complete_partial' }),
      t({ id: 'c', outcome: 'complete' }),
    ];
    expect(orderExamples(tasks).map((e) => [e.task.id, e.state])).toEqual([['c', 'complete'], ['p', 'partial'], ['n', 'nothing'], ['old', 'nothing'], ['f', 'failed']]);
  });
  it('gives the run time from start to finish', () => {
    expect(duration(t({ startedAt: '2026-12-12T10:00:00Z', finishedAt: '2026-12-12T10:01:11Z' }))).toBe('71 s');
    expect(duration(t({ startedAt: '2026-12-12T10:00:00Z', finishedAt: '2026-12-12T10:04:00Z' }))).toBe('4 min');
    expect(duration(t({}))).toBeUndefined();
  });
});
