// While a task runs: the five steps with the current one marked, and the backend's one-line message.
import type { TaskView } from '@/lib/contract';
import { STAGES } from '@/lib/labels';

export function ProgressSteps({ task }: { task: TaskView }) {
  const current = STAGES.findIndex((s) => s.stage === task.progress.stage);
  const listed = task.progress.searches.length;
  const done = task.progress.searches.filter((s) => s.status !== 'pending').length;
  return (
    <section aria-label="Progress" className="space-y-2">
      <ol className="flex flex-wrap gap-x-1 gap-y-2 text-sm">
        {STAGES.map((s, i) => {
          const state = task.status === 'queued' || i > current ? 'todo' : i < current ? 'done' : 'now';
          return (
            <li key={s.stage} aria-current={state === 'now' ? 'step' : undefined}
              className={`flex items-center gap-1 rounded px-2 py-1 ${state === 'now' ? 'bg-accent-soft text-accent font-medium' : state === 'done' ? 'text-ink' : 'text-faint'}`}>
              <span aria-hidden>{state === 'done' ? '✓' : state === 'now' ? '●' : '○'}</span>{s.label}
            </li>
          );
        })}
      </ol>
      {task.status === 'running' && listed > 0 ? (
        // Counted from the searches the task has listed, not totalSteps: that counts every step, not only searches.
        <div className="flex max-w-sm items-center gap-3 text-xs text-muted">
          {done < listed && (
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-sunk" aria-hidden>
              <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${(done / listed) * 100}%` }} />
            </div>
          )}
          <span data-steps>{done < listed ? `${done} of ${listed} searches done` : `${done} search${done === 1 ? '' : 'es'} done`}</span>
        </div>
      ) : null}
      <p className="text-sm text-muted" aria-live="polite">{task.status === 'queued' ? 'Waiting for a worker to pick this up' : task.progress.message}</p>
    </section>
  );
}
