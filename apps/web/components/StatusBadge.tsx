import type { TaskStatus } from '@/lib/contract';
import { STATUS_LABEL } from '@/lib/labels';

const STYLE: Record<TaskStatus, string> = {
  queued: 'border-rule text-muted',
  running: 'border-accent text-accent',
  completed: 'border-ok text-ok',
  failed: 'border-fail text-fail bg-fail-soft',
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span data-status={status} className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-xs font-medium ${STYLE[status]}`}>
      {status === 'running' && <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />}
      {STATUS_LABEL[status]}
    </span>
  );
}
