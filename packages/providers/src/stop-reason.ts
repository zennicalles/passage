import { PipelineStop, ProviderFailure, type FailedReason } from '@research-service/shared';

/**
 * What the pipeline threw, as the reason the task failed. The worker calls this after ruling out a lost lease or a
 * shutdown, which end the attempt but not the task.
 */
export function stopReasonOf(error: unknown): FailedReason {
  if (error instanceof PipelineStop) return error.reason;
  if (error instanceof ProviderFailure) {
    if (error.kind === 'rejected') return 'provider_rejected';
    if (error.kind === 'out_of_credit') return 'out_of_credit';
    return 'provider_error';
  }
  return 'internal';
}
