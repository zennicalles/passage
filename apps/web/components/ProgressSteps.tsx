// While a task runs: the five steps with the current one marked, and the backend's one-line message.
import type { TaskView } from '@/lib/contract';
import { STAGES } from '@/lib/labels';

export function ProgressSteps({ task }: { task: TaskView }) {
  const current = STAGES.findIndex((s) => s.stage === task.progress.stage);
  const listed = task.progress.searches.length;
  const done = task.progress.searches.filter((s) => s.status !== 'pending').length;
  return (
    <section aria-label="Progress" className="space-y-2">
      <ol className="space-y-0.5 text-sm">
        {STAGES.map((s, i) => {
          const state = task.status === 'queued' || i > current ? 'todo' : i < current ? 'done' : 'now';
          return (
            <li key={s.stage} aria-current={state === 'now' ? 'step' : undefined}
              className={`flex items-center gap-2 rounded px-2 py-1 ${state === 'now' ? 'bg-panel font-semibold text-ink shadow-[var(--shadow-float)]' : state === 'done' ? 'text-muted' : 'text-faint'}`}>
              <span aria-hidden className="w-3 text-center">{state === 'done' ? '✓' : state === 'now' ? '●' : '○'}</span><span className={state === 'now' && task.status === 'running' ? 'shimmer' : ''}>{s.label}</span>
            </li>
          );
        })}
      </ol>
      {task.status === 'running' && listed > 0 ? (
        // Counted from the searches the task has listed, not totalSteps: that counts every step, not only searches.
        <div className="flex max-w-sm items-center gap-3 text-xs text-muted">
          {done < listed && (
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-sunk" aria-hidden>
              <div className="h-full rounded-full bg-ink transition-[width] duration-500" style={{ width: `${(done / listed) * 100}%` }} />
            </div>
          )}
          <span data-steps>{done < listed ? `${done} of ${listed} searches done` : `${done} search${done === 1 ? '' : 'es'} done`}</span>
        </div>
      ) : null}
      <p className="text-sm text-muted" aria-live="polite">{task.status === 'queued' ? 'Waiting for a worker to pick this up' : task.progress.message}</p>
      {(task.status === 'running' || task.status === 'queued') && (
        <p data-wait-note className="text-xs text-muted">A report usually takes 1 to 3 minutes. You can leave this page: the task keeps running and stays under Your tasks on the home page.</p>
      )}
      {task.status === 'running' && task.progress.stage === 'writing' && (
        // Measured on the development runs: the first writing call takes about 55 to 95 s, up to about 3 min with a re-ask.
        <p data-writing-note className="text-xs text-faint">This is the longest step: usually 1 to 2 minutes, sometimes 3.</p>
      )}
    </section>
  );
}
