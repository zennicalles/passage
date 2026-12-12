// A task's own page. Rendered on the server first, so the report and its links are there even with scripts off;
// then TaskLive keeps it up to date in the browser.
import { notFound } from 'next/navigation';
import { TaskLive } from '@/components/TaskLive';
import { getTask, isTaskId } from '@/lib/backend';

export const dynamic = 'force-dynamic';

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isTaskId(id)) notFound();
  const result = await getTask(id);
  if (result.kind === 'error' && result.status === 404) notFound();
  if (result.kind !== 'ok') {
    const message = result.kind === 'error' ? result.body.error.message : 'Unexpected response.';
    return <p role="alert" className="card p-4 text-ink"><span aria-hidden className="alert-dot" />Could not load this task: {message}</p>;
  }
  return <TaskLive key={result.body.id} initial={result.body} />;
}
