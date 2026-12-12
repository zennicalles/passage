// Plain words for the closed lists in the contract.
import type { Stage, StopReason, TaskStatus } from './contract';

export const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
};

export const STAGES: { stage: Stage; label: string }[] = [
  { stage: 'planning', label: 'Plan' },
  { stage: 'searching', label: 'Search' },
  { stage: 'selecting', label: 'Select' },
  { stage: 'writing', label: 'Write' },
  { stage: 'checking', label: 'Check' },
];

export const STOP_REASON_LABEL: Record<StopReason, string> = {
  complete: 'Complete',
  complete_partial: 'Completed, stopped early',
  no_evidence: 'Nothing found',
  no_sources: 'No usable sources',
  provider_error: 'A provider kept failing',
  provider_rejected: 'A provider refused the request',
  out_of_credit: 'Out of search credit',
  budget_exceeded: 'Over budget',
  step_limit: 'Step limit reached',
  timeout: 'Time limit reached',
  invalid_output: 'The model returned unusable output',
  model_refused: 'The model declined the question',
  internal: 'Internal error',
};

export function formatUsd(usd: number): string {
  return usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(3)}`;
}
