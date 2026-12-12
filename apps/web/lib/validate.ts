// Checks a submission before it leaves our server, with the same schema the backend uses.
// Unknown fields are dropped by the schema.
import { CreateTaskRequest } from '@research-service/shared';

export const QUESTION_MIN = 10;
export const QUESTION_MAX = 2000;

type Parsed = { ok: true; value: CreateTaskRequest } | { ok: false; message: string };

export function parseCreateTask(body: unknown): Parsed {
  const result = CreateTaskRequest.safeParse(body);
  if (result.success) return { ok: true, value: result.data };
  const issue = result.error.issues[0];
  const where = issue?.path.join('.') || 'request';
  return { ok: false, message: `${where}: ${issue?.message ?? 'invalid'}` };
}
