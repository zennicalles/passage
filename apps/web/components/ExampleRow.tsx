// "See it first": finished tasks in each honest state, before a reviewer types anything. A simulated fault is
// labelled as one, so nothing on this row pretends to be a failure we did not cause.
import Link from 'next/link';
import type { TaskSummary } from '@/lib/contract';
import { duration, EXAMPLE_STATE, orderExamples, type ExampleState } from '@/lib/example-state';
import { formatUsd } from '@/lib/labels';

const TONE: Record<ExampleState, string> = {
  complete: 'border-ok text-ok',
  partial: 'border-warn text-warn bg-warn-soft',
  nothing: 'border-rule text-muted',
  failed: 'border-fail text-fail bg-fail-soft',
};

export function ExampleRow({ tasks }: { tasks: TaskSummary[] }) {
  const shown = orderExamples(tasks);
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby="see-it-first" className="space-y-3">
      <h2 id="see-it-first" className="label">See it first: finished tasks, one in each way a task can end</h2>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {shown.map(({ task, state }) => (
          <li key={task.id} data-example-state={state}>
            <Link href={`/t/${task.id}`} className="flex h-full flex-col gap-2 rounded-lg border border-rule bg-panel p-3 transition-colors hover:border-accent">
              <span className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className={`rounded border px-2 py-0.5 font-medium ${TONE[state]}`}>{EXAMPLE_STATE[state].label}</span>
                {task.simulated && <span className="rounded border border-rule px-2 py-0.5 text-muted">{state === 'failed' ? 'Simulated fault' : 'Simulated'}</span>}
              </span>
              <span className="line-clamp-3 text-sm font-medium leading-snug text-ink">{task.question}</span>
              <span className="text-xs leading-snug text-muted">{EXAMPLE_STATE[state].shows}</span>
              <span className="mt-auto font-mono text-xs text-faint">
                {[duration(task), formatUsd(task.costUsd)].filter(Boolean).join(' · ')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
