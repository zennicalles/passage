// POST: submit a question. GET: this browser's tasks, or specific tasks by id (?ids=a,b).
import { guard } from '@/lib/access';
import { createTask, getTasksByIds, listMyTasks } from '@/lib/backend';
import { ensureClientId, readClientId } from '@/lib/client-id';
import { badRequest, NO_STORE, toResponse } from '@/lib/http';
import { parseCreateTask } from '@/lib/validate';

export async function POST(request: Request) {
  const locked = guard(request, 'submit');
  if (locked) return locked;
  const idempotencyKey = request.headers.get('idempotency-key') ?? '';
  if (!/^[A-Za-z0-9-]{8,64}$/.test(idempotencyKey)) return badRequest('Missing idempotency key.');
  const parsed = parseCreateTask(await request.json().catch(() => undefined));
  if (!parsed.ok) return badRequest(parsed.message);
  const clientId = await ensureClientId();
  return toResponse(await createTask(parsed.value, idempotencyKey, clientId));
}

export async function GET(request: Request) {
  const locked = guard(request, 'read');
  if (locked) return locked;
  const ids = new URL(request.url).searchParams.get('ids');
  if (ids !== null) return toResponse(await getTasksByIds(ids.split(',')));
  const clientId = await readClientId();
  if (!clientId) return Response.json({ tasks: [] }, { headers: NO_STORE });
  return toResponse(await listMyTasks(clientId));
}
