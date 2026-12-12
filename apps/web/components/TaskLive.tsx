'use client';

// The task page's live part: polls until the task is final, then shows the report or the failure.
import type { TaskView } from '@/lib/contract';
import { formatUsd } from '@/lib/labels';
import { usePolledTask } from '@/lib/use-polled-task';
import { FailedPanel } from './FailedPanel';
import { ProgressSteps } from './ProgressSteps';
import { Report } from './Report';
import { StatusBadge } from './StatusBadge';

export function TaskLive({ initial }: { initial: TaskView }) {
  const { task, connection } = usePolledTask(initial);
  const running = task.status === 'queued' || task.status === 'running';
  return (
    <article className="space-y-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <StatusBadge status={task.status} />
          <span>Cost so far <span className="font-mono text-ink">{formatUsd(task.costUsd)}</span> of {formatUsd(task.limits.capUsd)} cap</span>
          {connection === 'retrying' && <span role="status" className="text-warn">Can’t reach the server, retrying…</span>}
          {connection === 'gone' && <span role="status" className="text-fail">This task no longer exists.</span>}
        </div>
        <h1 className="font-serif text-2xl leading-snug">{task.question}</h1>
      </header>
      {running && <ProgressSteps task={task} />}
      {task.status === 'failed' && <FailedPanel task={task} />}
      {task.status === 'completed' && task.report && (
        <>
          {task.report.note && <p className="rounded border border-warn bg-warn-soft p-3 text-sm">{task.report.note}</p>}
          <Report markdown={task.report.markdown} />
        </>
      )}
    </article>
  );
}
