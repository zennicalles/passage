// The 19 fault rows of CONTRACT.md Part 0 (C8), plus row 20 (CONTRACT.md Part 0, C8): one fault each, one expected StopReason each.
// `layer` says where a row can be produced: 'pipeline' rows run through the in-memory pipeline with the real Valyu
// client against the fake Valyu server; 'worker' rows need the worker handler (queue delivery, lease, kill, clock).
import type { StopReason } from '@research-service/shared';

export type FaultRow = { row: number; fault: string; expected: StopReason; layer: 'pipeline' | 'worker' };

export const FAULT_ROWS: readonly FaultRow[] = [
  { row: 1, fault: 'response lost after Valyu charged for it', expected: 'complete', layer: 'pipeline' },
  { row: 2, fault: 'the queue delivers the task again after it completed', expected: 'complete', layer: 'worker' },
  { row: 3, fault: 'two deliveries at once (the second gets 503)', expected: 'complete', layer: 'worker' },
  { row: 4, fault: 'SIGTERM mid-task', expected: 'complete', layer: 'worker' },
  { row: 5, fault: 'hard kill; the lease expires and another worker resumes', expected: 'complete', layer: 'worker' },
  { row: 6, fault: 'kill during the writer call', expected: 'complete', layer: 'worker' },
  { row: 7, fault: 'Valyu answers 429', expected: 'complete', layer: 'pipeline' },
  { row: 8, fault: 'one search fails', expected: 'complete', layer: 'pipeline' },
  { row: 9, fault: 'every search answers 5xx', expected: 'provider_error', layer: 'pipeline' },
  { row: 10, fault: 'the model fails until its retries are used up', expected: 'provider_error', layer: 'pipeline' },
  { row: 11, fault: 'Valyu answers 400', expected: 'provider_rejected', layer: 'pipeline' },
  { row: 12, fault: 'Valyu answers 402 (no credit)', expected: 'out_of_credit', layer: 'pipeline' },
  { row: 13, fault: 'the writer gives invalid output twice', expected: 'invalid_output', layer: 'pipeline' },
  { row: 14, fault: 'the cap is below planner + writer + compute at start', expected: 'budget_exceeded', layer: 'worker' },
  { row: 15, fault: '80% of the cap is spent', expected: 'complete_partial', layer: 'pipeline' },
  { row: 16, fault: 'maxSteps reached with passages held', expected: 'complete_partial', layer: 'pipeline' },
  { row: 17, fault: 'maxSteps reached with no passages', expected: 'step_limit', layer: 'pipeline' },
  { row: 18, fault: 'the runtime cap passes', expected: 'timeout', layer: 'worker' },
  // Item 22 (13 Dec): an honest empty answer is a completed task with the code-written "nothing found" report.
  { row: 19, fault: 'every search comes back empty', expected: 'no_evidence', layer: 'pipeline' },
  // Added 12 Dec with the model_refused stop reason (CONTRACT Part 0 item 17).
  { row: 20, fault: 'the model declines to answer (refusal)', expected: 'model_refused', layer: 'pipeline' },
  // Added 12 Dec with simulateFailure 'worker_crash' (CONTRACT Part 0 item 19): the process dies mid-task.
  { row: 21, fault: 'the worker process dies with a paid call in flight', expected: 'complete', layer: 'worker' },
  // Item 22: nothing kept and a search failed is not "nothing found": the failure may have hidden the evidence.
  { row: 22, fault: 'one search fails and every other comes back empty', expected: 'provider_error', layer: 'pipeline' },
];

/** Thrown when a fault test's fault never happened: such a test proves nothing, so it must fail. */
export class FaultNotFired extends Error {
  override readonly name = 'FaultNotFired';
}

export function assertFired(row: number, evidence: number | boolean, what: string): void {
  if (evidence === false || evidence === 0) throw new FaultNotFired(`row ${row}: the fault never fired (${what})`);
}
