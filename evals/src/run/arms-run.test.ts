import { describe, expect, it } from 'vitest';
import { isHarnessFault, rowsOf } from './arms-run.ts';

describe('arms-run rows for the gate', () => {
  it("scores a missing arm as the arm's own failure unless a provider outage caused it", () => {
    const rows = rowsOf([{ question: 'q1', arms: { off: { found: ['A'], missed: [], total: 1, recall: 1, costUsd: 0, secs: 1, requests: [] } }, foundOnlyByFollowUp: [], errors: { on: 'step cap reached', control: 'Valyu 503 after retries' } }], ['off', 'on', 'control']);
    expect(rows.map((r) => [r.arm, r.outcome, r.harnessFault])).toEqual([['off', 'complete', false], ['on', 'failed', false], ['control', 'failed', true]]);
    expect(isHarnessFault('out_of_credit')).toBe(true);
    expect(isHarnessFault('invalid planner output')).toBe(false);
  });
});
