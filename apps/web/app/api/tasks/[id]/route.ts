// GET one task. Passes If-None-Match through, so an unchanged task costs a 304 with no body.
import { guard } from '@/lib/access';
import { getTask, isTaskId } from '@/lib/backend';
import { NO_STORE, toResponse } from '@/lib/http';

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const locked = guard(request, 'read');
  if (locked) return locked;
  const { id } = await ctx.params;
  if (!isTaskId(id)) {
    return Response.json({ error: { code: 'not_found', message: 'No task with that id.' } }, { status: 404, headers: NO_STORE });
  }
  return toResponse(await getTask(id, request.headers.get('if-none-match') ?? undefined));
}
