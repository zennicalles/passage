import { z } from 'zod';
import type { FailedReason } from './lists.ts';

/** Every error code an endpoint can return. A client can switch on `code`; `message` is for people. */
export const ErrorCode = z.enum([
  'validation_failed', // 400
  'simulation_disabled', // 400: simulateFailure sent, but the server does not allow it
  'unauthorized', // 401
  'not_found', // 404
  'idempotency_conflict', // 409: same Idempotency-Key, different question or options
  'daily_cap_reached', // 429: today's spend across all tasks is used up
  'too_many_running', // 429: this browser already has tasks running
  'enqueue_failed', // 503: the task was saved but not queued; send the same request again
  'lease_held', // 503, worker only: another attempt is running this task
  'shutting_down', // 503, worker only: the instance is stopping; the queue retries
  'internal', // 500
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorBody = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    retryAfterSeconds: z.number().int().positive().optional(),
    /** On a 503 enqueue_failed with no Idempotency-Key: the task that was saved and then failed unstarted. */
    taskId: z.string().optional(),
  }),
});
export type ErrorBody = z.infer<typeof ErrorBody>;

/** One table from failure reason to what the user reads. The internal cause is stored and logged, never shown. */
export const FAILURE_MESSAGES: Readonly<Record<FailedReason, { message: string; retryable: boolean }>> = {
  no_sources: {
    message: 'Every search came back empty, so there was nothing to write a report from. Try wording the question differently or widening the date range.',
    retryable: false,
  },
  provider_error: {
    message: 'A service we depend on (search or the language model) kept failing after several tries. Submitting again later may work.',
    retryable: true,
  },
  provider_rejected: {
    message: 'A service we depend on refused our request. This is a fault on our side, not in your question.',
    retryable: false,
  },
  out_of_credit: {
    message: 'The search service has no credit left for this demo, so the task stopped before spending more.',
    retryable: false,
  },
  budget_exceeded: {
    message: 'This task reached its spending cap before it could write a report, so it stopped. What it spent is shown in its cost.',
    retryable: false,
  },
  step_limit: {
    message: 'The task reached its limit on paid calls before it found any usable source.',
    retryable: false,
  },
  timeout: {
    message: 'The task ran out of time before it could finish. Submitting again may work.',
    retryable: true,
  },
  invalid_output: {
    message: 'The language model did not produce a usable answer: it was cut off at its length limit, or its report failed our citation checks twice. Submitting again may work.',
    retryable: true,
  },
  internal: {
    message: 'Something went wrong on our side. Submitting again may work.',
    retryable: true,
  },
  model_refused: {
    message: 'The language model declined to answer this question. Rewording the question may help.',
    retryable: false,
  },
};

/** Put in front of the normal message when the failure was simulated on request. */
export const SIMULATED_PREFIX = 'Simulated: ';
