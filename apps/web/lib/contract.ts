// The API contract, from packages/shared (the one source of truth), plus two small helpers for the web app.
import type { Report, TaskStatus } from '@research-service/shared';

export type {
  CardKind,
  CostLine,
  CreateTaskRequest,
  DateRange,
  NamedStudy,
  Passage,
  SearchRecord,
  SearchStatus,
  SimulatedFailure,
  Source,
  SourceCard,
  SourceFamily,
  Stage,
  StopReason,
  TaskError,
  TaskStatus,
  TaskSummary,
  TaskView,
  TrialFlag,
} from '@research-service/shared';

// What our own server routes send the browser on an error: the backend's codes plus two of our own
// (backend_unreachable, backend_error) for when the backend did not answer properly.
export interface ApiErrorBody { error: { code: string; message: string; retryAfterSeconds?: number } }

export type NumberNotFound = Report['numbersNotFound'][number];

export function isFinal(status: TaskStatus): boolean {
  return status === 'completed' || status === 'failed';
}
