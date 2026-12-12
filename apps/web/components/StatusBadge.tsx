import type { StopReason, TaskStatus } from '@/lib/contract';
import { STATUS_LABEL, STOP_REASON_LABEL } from '@/lib/labels';

const STYLE: Record<TaskStatus, string> = {
  queued: 'border-rule text-muted',
  running: 'border-accent text-accent',
  completed: 'border-ok text-ok',
  failed: 'border-fail text-fail bg-fail-soft',
};

/**
 * A report that stopped early is never shown as plainly "Completed". "Nothing found" (item 22) is a completed result,
 * shown neutrally: neither the success green nor the failure red.
 */
export function StatusBadge({ status, outcome }: { status: TaskStatus; outcome?: StopReason }) {
  const partial = status === 'completed' && outcome === 'complete_partial';
  const nothing = status === 'completed' && outcome === 'no_evidence';
  const style = partial ? 'border-warn text-warn bg-warn-soft' : nothing ? 'border-rule-strong text-muted' : STYLE[status];
  return (
    <span data-status={status} data-outcome={outcome} className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${style}`}>
      {status === 'running' && <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}
      {partial ? STOP_REASON_LABEL.complete_partial : nothing ? STOP_REASON_LABEL.no_evidence : STATUS_LABEL[status]}
    </span>
  );
}
