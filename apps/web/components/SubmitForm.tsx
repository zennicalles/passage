'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { SimulatedFailure } from '@/lib/contract';
import { submitQuestion } from '@/lib/submit';
import { QUESTION_MAX, QUESTION_MIN } from '@/lib/validate';

const SIMULATE_OPTIONS: { value: '' | SimulatedFailure; label: string }[] = [
  { value: '', label: 'No — run normally' },
  { value: 'provider_error', label: 'Search provider keeps failing' },
  { value: 'timeout', label: 'Task runs out of time' },
  { value: 'no_sources', label: 'No usable sources found' },
];

export function SubmitForm({ examples }: { examples: string[] }) {
  const router = useRouter();
  const [question, setQuestion] = useState('');
  const [simulate, setSimulate] = useState<'' | SimulatedFailure>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // One key per submission: a double click or a retried request finds the same task instead of starting a second one.
  const idempotencyKey = useRef<string>('');
  const box = useRef<HTMLTextAreaElement>(null);
  // The '/' key on a task page comes here as /#question.
  useEffect(() => { if (location.hash === '#question') box.current?.focus(); }, []);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
    setBusy(true);
    setError(undefined);
    const result = await submitQuestion(
      simulate ? { question, options: { simulateFailure: simulate } } : { question },
      idempotencyKey.current,
    );
    if (result.ok) {
      idempotencyKey.current = '';
      router.push(`/t/${result.task.id}`);
      return;
    }
    setBusy(false);
    setError(result.message);
  }

  const length = question.trim().length;
  return (
    <form onSubmit={onSubmit} className="space-y-3" aria-describedby={error ? 'submit-error' : undefined}>
      <label htmlFor="question" className="block text-sm font-medium">Research question</label>
      <textarea
        ref={box}
        id="question"
        name="question"
        value={question}
        onChange={(e) => { setQuestion(e.target.value); idempotencyKey.current = ''; }}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSubmit(e); }}
        rows={3}
        maxLength={QUESTION_MAX}
        placeholder="e.g. What is the trial evidence for SGLT2 inhibitors in heart failure with preserved ejection fraction?"
        className="w-full rounded border border-rule bg-panel p-3 font-serif text-base leading-relaxed placeholder:text-faint"
      />
      {examples.length > 0 && (
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="text-muted">Try:</span>
          {examples.map((q) => (
            <button key={q} type="button" onClick={() => { setQuestion(q); idempotencyKey.current = ''; }}
              className="rounded border border-rule px-2 py-0.5 text-left text-muted hover:border-accent hover:text-accent">
              {q}
            </button>
          ))}
        </div>
      )}
      <details className="text-sm text-muted">
        <summary className="cursor-pointer">For reviewers: simulate a failure</summary>
        <label htmlFor="simulate" className="mt-2 block">Make this task fail on purpose (no searches are paid for):</label>
        <select id="simulate" value={simulate} onChange={(e) => setSimulate(e.target.value as '' | SimulatedFailure)}
          className="mt-1 rounded border border-rule bg-panel px-2 py-1">
          {SIMULATE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </details>
      <div className="flex items-center gap-4">
        <button type="submit" disabled={busy || length < QUESTION_MIN}
          className="rounded bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-40">
          {busy ? 'Submitting…' : 'Research this'}
        </button>
        <span className="text-xs text-faint">Ctrl + Enter to submit · a task takes a few minutes</span>
      </div>
      {error && <p id="submit-error" role="alert" className="rounded border border-fail bg-fail-soft p-3 text-sm text-fail">{error}</p>}
    </form>
  );
}
