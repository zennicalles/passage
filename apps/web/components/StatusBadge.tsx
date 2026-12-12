import type { StopReason, TaskStatus } from '@/lib/contract';
import { STATUS_LABEL, STOP_REASON_LABEL } from '@/lib/labels';

const STYLE: Record<TaskStatus, string> = {
  queued: 'border-rule text-muted',
  running: 'border-accent text-accent',
  completed: 'border-ok text-ok',
  failed: 'border-fail text-fail bg-fail-soft',
};

/** A report that stopped early is never shown as plainly "Completed". */
export function StatusBadge({ status, outcome }: { status: TaskStatus; outcome?: StopReason }) {
  const partial = status === 'completed' && outcome === 'complete_partial';
  return (
    <span data-status={status} data-outcome={outcome} className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${partial ? 'border-warn text-warn bg-warn-soft' : STYLE[status]}`}>
      {status === 'running' && <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}
      {partial ? STOP_REASON_LABEL.complete_partial : STATUS_LABEL[status]}
    </span>
  );
}
