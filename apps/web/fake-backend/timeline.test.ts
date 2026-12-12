// The fake must speak the real contract: every view it can produce passes the shared TaskView schema.
import { TaskView } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { viewAt, type FakeTask } from './timeline.ts';

const TICK = 1000;
const task = (simulateFailure?: 'provider_error' | 'timeout' | 'no_sources'): FakeTask => ({
  id: 'fake1', request: { question: 'Does drug X reduce outcome Y?', ...(simulateFailure ? { options: { simulateFailure } } : {}) },
  createdAtMs: 0,
});

describe('fake timeline', () => {
  for (const failure of [undefined, 'provider_error', 'timeout', 'no_sources'] as const) {
    it(`produces only valid views (${failure ?? 'success'})`, () => {
      for (let ms = 0; ms <= 10 * TICK; ms += TICK / 4) {
        const result = TaskView.safeParse(viewAt(task(failure), ms, TICK));
        expect(result.success, `at ${ms} ms: ${JSON.stringify(result.error?.issues)}`).toBe(true);
      }
    });
  }

  it('covers every card kind and every search status the web app must draw', () => {
    const done = viewAt(task(), 10 * TICK, TICK);
    expect(new Set(done.sources!.map((s) => s.card.kind))).toEqual(new Set(['paper', 'preprint', 'trial', 'patent', 'drug_label', 'web', 'other']));
    expect(new Set(done.progress.searches.map((s) => s.status))).toEqual(new Set(['done', 'empty', 'partial', 'failed', 'skipped_budget']));
  });
});
