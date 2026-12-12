// A compact list of tasks: status, question, cost. Used for "Your tasks" and "Examples".
import Link from 'next/link';
import type { TaskSummary } from '@/lib/contract';
import { formatUsd } from '@/lib/labels';
import { StatusBadge } from './StatusBadge';

export function TaskList({ tasks, empty }: { tasks: TaskSummary[]; empty: string }) {
  if (tasks.length === 0) return <p className="text-sm text-faint">{empty}</p>;
  return (
    <ul className="divide-y divide-rule">
      {tasks.map((t) => (
        <li key={t.id}>
          <Link href={`/t/${t.id}`} className="flex items-baseline gap-3 py-2 hover:text-accent">
            <StatusBadge status={t.status} outcome={t.outcome} />
            <span className="flex-1 text-sm leading-snug">{t.question}</span>
            <span className="font-mono text-xs text-muted">{formatUsd(t.costUsd)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
