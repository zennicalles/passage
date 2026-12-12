// A compact list of tasks: status, question, cost. Used for "Your tasks" and "Examples".
import Link from 'next/link';
import type { TaskSummary } from '@/lib/contract';
import { formatUsd } from '@/lib/labels';
import { StatusBadge } from './StatusBadge';

export function TaskList({ tasks, empty }: { tasks: TaskSummary[]; empty: { title: string; text: string } }) {
  if (tasks.length === 0) {
    return (
      <div data-empty className="rounded-lg border border-dashed border-rule-strong px-4 py-5 text-sm">
        <p className="font-medium text-ink">{empty.title}</p>
        <p className="mt-1 leading-relaxed text-muted">{empty.text}</p>
      </div>
    );
  }
  return (
    <ul className="divide-y divide-rule">
      {tasks.map((t) => (
        <li key={t.id}>
          <Link href={`/t/${t.id}`} prefetch={false} className="group flex items-baseline gap-3 py-2.5">
            <StatusBadge status={t.status} outcome={t.outcome} />
            <span className="flex-1 text-sm leading-snug group-hover:underline group-hover:decoration-rule-strong group-hover:underline-offset-2">{t.question}</span>
            <span className="font-mono text-xs text-muted">{formatUsd(t.costUsd)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
