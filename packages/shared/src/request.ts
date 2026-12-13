import { z } from 'zod';
import { SimulatedFailure, SourceFamily } from './lists.ts';

const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use YYYY-MM-DD');

/** Publication dates to search within. Every search in the task uses it, the follow-up round included. */
export const DateRange = z
  .object({ from: IsoDay.optional(), to: IsoDay.optional() })
  .refine((r) => !r.from || !r.to || r.from <= r.to, { message: 'from must not be after to' });
export type DateRange = z.infer<typeof DateRange>;

export const TaskOptions = z.object({
  dateRange: DateRange.optional(),
  sourceFamilies: z.array(SourceFamily).min(1).optional(),
  /** Honoured only when the server sets ALLOW_SIMULATED_FAILURES=true; otherwise POST answers 400. */
  simulateFailure: SimulatedFailure.optional(),
});
export type TaskOptions = z.infer<typeof TaskOptions>;

/**
 * POST /tasks body.
 * Headers: Authorization: Bearer <key>; Idempotency-Key (optional and recommended, a UUID works: the same key returns the same task);
 * X-Client-Id (optional: the browser's id, which only scopes the paged task list).
 */
export const CreateTaskRequest = z.object({
  question: z.string().trim().min(10).max(2000),
  options: TaskOptions.optional(),
});
export type CreateTaskRequest = z.infer<typeof CreateTaskRequest>;

/** GET /tasks query: either ids (any task, max 20) or a page of this browser's own tasks. */
export const ListTasksQuery = z.object({
  ids: z
    .string()
    .transform((s) => s.split(',').filter(Boolean))
    .pipe(z.array(z.string().min(1)).min(1).max(20))
    .optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().optional(),
});
export type ListTasksQuery = z.infer<typeof ListTasksQuery>;

/** Body of the worker's POST /run, sent only by the queue. */
export const RunRequest = z.object({ taskId: z.string().min(1) });
export type RunRequest = z.infer<typeof RunRequest>;
