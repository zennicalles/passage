// Sends a question to our server route and turns every outcome into either a task id or a message for the user.
import type { ApiErrorBody, CreateTaskRequest, TaskSummary } from './contract';

export type SubmitResult = { ok: true; task: TaskSummary } | { ok: false; message: string; needsCode?: true };

const MESSAGES: Record<string, string> = {
  daily_cap_reached: "Today's research budget is used up. Please try again tomorrow.",
  too_many_running: 'You already have two tasks running. Wait for one to finish, then submit again.',
  idempotency_conflict: 'That submission clashed with an earlier one. Please submit again.',
  simulation_disabled: 'Simulated failures are switched off on this server.',
  backend_unreachable: 'The research service did not answer. Please try again in a moment.',
};

export async function submitQuestion(request: CreateTaskRequest, idempotencyKey: string): Promise<SubmitResult> {
  let res: Response;
  try {
    res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify(request),
    });
  } catch {
    return { ok: false, message: 'Could not reach the server. Check your connection and submit again.' };
  }
  const body = await res.json().catch(() => undefined);
  if (res.ok && body && typeof body === 'object' && 'task' in body) return { ok: true, task: (body as { task: TaskSummary }).task };
  // Vercel's firewall answers a rate-limited request itself, without our JSON body.
  if (res.status === 429 && !(body && typeof body === 'object' && 'error' in body)) {
    return { ok: false, message: 'Too many questions from this address. Try again in a few minutes.' };
  }
  const error = (body as ApiErrorBody | undefined)?.error;
  if (!error) return { ok: false, message: `Something went wrong (HTTP ${res.status}).` };
  if (error.code === 'daily_cap_reached' && error.retryAfterSeconds) {
    return { ok: false, message: `Today's research budget is used up. It resets in about ${aboutWait(error.retryAfterSeconds)}.` };
  }
  // The code this browser gave is no longer good (it was changed): the form asks for it again.
  if (error.code === 'access_required') return { ok: false, message: error.message, needsCode: true };
  const wait = error.retryAfterSeconds ? ` (about ${aboutWait(error.retryAfterSeconds)})` : '';
  return { ok: false, message: `${MESSAGES[error.code] ?? error.message}${wait}` };
}

/** A wait in the unit a person would use: minutes up to an hour and a half, then hours. */
export function aboutWait(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `${minutes} min`;
  return `${Math.round(minutes / 60)} hours`;
}
