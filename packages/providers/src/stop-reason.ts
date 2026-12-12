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
    // The model's answer was cut off at its output limit: what came back is not a usable answer.
    if (error.kind === 'truncated') return 'invalid_output';
    // The model declined the question (Part 0 item 17): its own reason, never worded as our fault.
    if (error.kind === 'refused') return 'model_refused';
    return 'provider_error';
  }
  return 'internal';
}
