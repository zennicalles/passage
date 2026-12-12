import { describe, expect, it } from 'vitest';
import { reliabilityFrom } from './reliability.ts';
import { FAULT_ROWS } from './table.ts';

describe('reliabilityFrom', () => {
  it('passes only rows whose test passed, marks unfired faults, and leaves rows with no result as not run', () => {
    const rows = reliabilityFrom({ testResults: [{ assertionResults: [
      { title: 'row 1: response lost after Valyu charged for it → complete', status: 'passed' },
      { title: 'row 7: Valyu answers 429 → complete', status: 'failed', failureMessages: ['FaultNotFired: row 7: the fault never fired (no 429 was sent)'] },
      { title: 'row 8: one search fails → complete', status: 'failed', failureMessages: ['AssertionError: expected provider_error to be complete'] },
      { title: 'row 2: the queue delivers the task again after it completed → complete', status: 'skipped' },
    ] }] });
    expect(rows).toHaveLength(FAULT_ROWS.length);
    const at = (n: number) => rows[n - 1]!;
    expect(at(1)).toMatchObject({ fired: true, passed: true, got: 'complete' });
    expect(at(7)).toMatchObject({ fired: false, passed: false, got: null });
    expect(at(8)).toMatchObject({ fired: true, passed: false });
    expect(at(2)).toMatchObject({ fired: false, passed: false });
    expect(at(12)).toMatchObject({ fired: false, passed: false }); // no result at all
  });
});
