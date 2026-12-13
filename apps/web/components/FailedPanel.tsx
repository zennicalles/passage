'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import type { TaskView } from '@/lib/contract';
import { formatUsd, STOP_REASON_LABEL } from '@/lib/labels';
import { submitQuestion } from '@/lib/submit';

/** The service a stored error names, in a reader's words. */
const SERVICE = { valyu: 'Search (Valyu)', model: 'The language model' } as const;

/** The heading names the failing service when the stored error records it; otherwise the reason's plain words. */
function failedTitle(task: TaskView, reason: keyof typeof STOP_REASON_LABEL): string {
  const service = task.error?.provider ? SERVICE[task.error.provider] : undefined;
  if (service && reason === 'provider_error') return `${service} kept failing`;
  if (service && reason === 'provider_rejected') return `${service} refused the request`;
  return STOP_REASON_LABEL[reason];
}

// A failed task says plainly why, what was done before it stopped, and what it cost. It never shows a partial report.
export function FailedPanel({ task }: { task: TaskView }) {
  const router = useRouter();
  const key = useRef(crypto.randomUUID());
  const [error, setError] = useState<string>();
  const reason = task.error?.reason ?? task.outcome ?? 'internal';
  const finishedSearches = task.progress.searches.filter((s) => s.status !== 'pending').length;

  async function runAgain() {
    const result = await submitQuestion({ question: task.question }, key.current);
    if (result.ok) router.push(`/t/${result.task.id}`);
    else setError(result.message);
  }

  return (
    <section role="alert" aria-label="Task failed" className="card max-w-[44rem] space-y-3 p-5">
      <h2 className="flex flex-wrap items-baseline font-serif text-[1.375rem] leading-tight text-ink">
        <span aria-hidden className="alert-dot" />Failed: {failedTitle(task, reason)}{task.simulated && <span className="ml-2 rounded-full border border-rule-strong px-2 font-sans text-xs text-muted">simulated</span>}
      </h2>
      <p className="text-ink">{task.error?.message ?? 'The task stopped without a message.'}</p>
      {task.simulated && (reason === 'provider_error' || reason === 'provider_rejected') && (
        <p className="text-sm text-muted">The fault was simulated on request, so no real service failed and there is none to name.</p>
      )}
      <p className="text-sm text-muted">
        Before it stopped: {finishedSearches} search{finishedSearches === 1 ? '' : 'es'} finished, {formatUsd(task.cost.spentUsd)} spent.
      </p>
      {task.error?.retryable && (
        <button type="button" onClick={runAgain} className="btn btn-primary h-auto min-h-10 whitespace-normal py-2 text-center">
          {task.simulated ? 'Run the same question again, without the fault' : 'Run the same question again'}
        </button>
      )}
      {error && <p className="text-sm text-ink"><span aria-hidden className="alert-dot" />{error}</p>}
    </section>
  );
}
