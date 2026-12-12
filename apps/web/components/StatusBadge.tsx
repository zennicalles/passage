import type { StopReason, TaskStatus } from '@/lib/contract';
import { STATUS_LABEL, STOP_REASON_LABEL } from '@/lib/labels';

const STYLE: Record<TaskStatus, string> = {
  queued: 'border-rule-strong text-muted',
  running: 'border-ink text-ink',
  completed: 'border-rule-strong text-ink',
  failed: 'border-rule-strong text-ink',
};

/**
 * A report that stopped early is never shown as plainly "Completed". "Nothing found" is a completed result,
 * shown neutrally: neither the success green nor the failure red.
 */
export function StatusBadge({ status, outcome }: { status: TaskStatus; outcome?: StopReason }) {
  const partial = status === 'completed' && outcome === 'complete_partial';
  const nothing = status === 'completed' && outcome === 'no_evidence';
  const style = partial ? 'border-rule-strong text-ink' : nothing ? 'border-rule-strong text-muted' : STYLE[status];
  const problem = partial || status === 'failed';
  return (
    <span data-status={status} data-outcome={outcome} className={`inline-flex items-center rounded-full border bg-panel/70 px-2.5 py-0.5 text-xs font-semibold ${style}`}>
      {problem && <span aria-hidden className="alert-dot" />}
      {status === 'running' && <span aria-hidden className="mr-1.5 h-1.5 w-1.5 animate-pulse rounded-full bg-ink" />}
      {partial ? STOP_REASON_LABEL.complete_partial : nothing ? STOP_REASON_LABEL.no_evidence : STATUS_LABEL[status]}
    </span>
  );
}
