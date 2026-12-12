// "See it first": finished tasks in each honest state, before a reviewer types anything. A simulated fault is
// labelled as one, so nothing on this row pretends to be a failure we did not cause.
import Link from 'next/link';
import type { TaskSummary } from '@/lib/contract';
import { duration, EXAMPLE_STATE, orderExamples, type ExampleState } from '@/lib/example-state';
import { formatUsd } from '@/lib/labels';

const TONE: Record<ExampleState, string> = {
  complete: 'text-ink',
  partial: 'text-ink',
  nothing: 'text-muted',
  failed: 'text-ink',
};
const PROBLEM: Record<ExampleState, boolean> = { complete: false, partial: true, nothing: false, failed: true };

export function ExampleRow({ tasks }: { tasks: TaskSummary[] }) {
  const shown = orderExamples(tasks);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="see-it-first" className="space-y-3">
      <h2 id="see-it-first" className="label">See it first: finished tasks, one in each way a task can end</h2>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {shown.map(({ task, state }, i) => (
          <li key={task.id} data-example-state={state} className="rise-in" style={{ '--order': i } as React.CSSProperties}>
            {/* No prefetch: a task page renders per request, so each prefetch would be a server call nobody asked for. */}
            <Link href={`/t/${task.id}`} prefetch={false} className="card flex h-full flex-col gap-2.5 p-4 transition-shadow duration-200 hover:shadow-[var(--shadow-lift)]">
              <span className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className={`inline-flex items-center rounded-full border border-rule-strong px-2.5 py-0.5 font-semibold ${TONE[state]}`}>{PROBLEM[state] && <span aria-hidden className="alert-dot" />}{EXAMPLE_STATE[state].label}</span>
                {task.simulated && <span className="rounded-full border border-rule px-2.5 py-0.5 text-muted">{state === 'failed' ? 'Simulated fault' : 'Simulated'}</span>}
              </span>
              <span className="line-clamp-3 font-serif text-[1.125rem] leading-snug text-ink">{task.question}</span>
              <span className="text-xs leading-snug text-muted">{EXAMPLE_STATE[state].shows}</span>
              <span className="mt-auto font-mono text-xs text-faint">
                {[state === 'failed' && task.costUsd < 0.001 ? 'Stopped before any search' : duration(task), formatUsd(task.costUsd)].filter(Boolean).join(' · ')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
