'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import type { TaskView } from '@/lib/contract';
import { formatUsd, STOP_REASON_LABEL } from '@/lib/labels';
import { submitQuestion } from '@/lib/submit';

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
    <section role="alert" aria-label="Task failed" className="space-y-2 rounded border border-fail bg-fail-soft p-4">
      <h2 className="font-medium text-fail">
        Failed: {STOP_REASON_LABEL[reason]}{task.simulated && <span className="ml-2 rounded border border-fail px-1.5 text-xs">simulated</span>}
      </h2>
      <p className="text-ink">{task.error?.message ?? 'The task stopped without a message.'}</p>
      <p className="text-sm text-muted">
        Before it stopped: {finishedSearches} search{finishedSearches === 1 ? '' : 'es'} finished, {formatUsd(task.cost.spentUsd)} spent.
      </p>
      {task.error?.retryable && (
        <button type="button" onClick={runAgain} className="rounded border border-fail px-3 py-1 text-sm text-fail hover:bg-white">
          Run the same question again
        </button>
      )}
      {error && <p className="text-sm text-fail">{error}</p>}
    </section>
  );
}
