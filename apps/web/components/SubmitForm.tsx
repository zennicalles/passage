'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { SimulatedFailure } from '@/lib/contract';
import { rangeFromYears } from '@/lib/date-range';
import { submitQuestion } from '@/lib/submit';
import { QUESTION_MAX, QUESTION_MIN } from '@/lib/validate';

const SIMULATE_OPTIONS: { value: '' | SimulatedFailure; label: string }[] = [
  { value: '', label: 'No — run normally' },
  { value: 'provider_error', label: 'Search provider keeps failing' },
  { value: 'timeout', label: 'Task runs out of time' },
  { value: 'no_sources', label: 'Nothing found (a completed result, not a failure)' },
  { value: 'worker_crash', label: 'Worker crashes mid-task (it should recover)' },
];

/** Sends the access code to the server, which sets an httpOnly cookie. Returns an error message, or null. */
async function unlock(code: string): Promise<string | null> {
  const res = await fetch('/api/access', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
    .catch(() => undefined);
  if (res?.ok) return null;
  const body = (await res?.json().catch(() => undefined)) as { error?: { message?: string } } | undefined;
  return body?.error?.message ?? 'Could not check the code. Try again.';
}

/** codeHint is set when starting a task needs the access code and this browser has not given it yet. */
export function SubmitForm({ examples, codeHint }: { examples: string[]; codeHint?: string }) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(Boolean(codeHint));
  const [question, setQuestion] = useState('');
  const [fromYear, setFromYear] = useState('');
  const [toYear, setToYear] = useState('');
  const thisYear = new Date().getFullYear();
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
    const range = rangeFromYears(fromYear, toYear, thisYear);
    if (!range.ok) {
      setError(range.message);
      return;
    }
    setBusy(true);
    setError(undefined);
    if (needCode) {
      const problem = await unlock(code);
      if (problem) {
        setBusy(false);
        setError(problem);
        return;
      }
      setNeedCode(false);
    }
    const options = { ...(range.value ? { dateRange: range.value } : {}), ...(simulate ? { simulateFailure: simulate } : {}) };
    const result = await submitQuestion(
      Object.keys(options).length > 0 ? { question, options } : { question },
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
              className="rounded border border-rule px-2 py-0.5 text-left text-muted hover:border-ink hover:text-ink">
              {q}
            </button>
          ))}
        </div>
      )}
      <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <legend className="sr-only">Narrow by publication date</legend>
        <span className="text-muted">Evidence published</span>
        <label className="inline-flex items-center gap-1.5">
          <span className="text-muted">from</span>
          <input name="fromYear" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="any" value={fromYear}
            onChange={(e) => { setFromYear(e.target.value); idempotencyKey.current = ''; }}
            aria-label="From year" className="w-16 rounded border border-rule bg-panel px-2 py-1 font-mono" />
        </label>
        <label className="inline-flex items-center gap-1.5">
          <span className="text-muted">to</span>
          <input name="toYear" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="now" value={toYear}
            onChange={(e) => { setToYear(e.target.value); idempotencyKey.current = ''; }}
            aria-label="To year" className="w-16 rounded border border-rule bg-panel px-2 py-1 font-mono" />
        </label>
        <span className="flex gap-1.5">
          {[2, 5].map((n) => (
            <button key={n} type="button" onClick={() => { setFromYear(String(thisYear - n + 1)); setToYear(''); idempotencyKey.current = ''; }}
              aria-pressed={fromYear === String(thisYear - n + 1) && toYear === ''}
              className="rounded border border-rule px-2 py-0.5 text-muted hover:border-ink hover:text-ink aria-pressed:border-ink aria-pressed:text-ink aria-pressed:bg-sunk">
              Last {n} years
            </button>
          ))}
          <button type="button" onClick={() => { setFromYear(''); setToYear(''); idempotencyKey.current = ''; }}
            aria-pressed={fromYear === '' && toYear === ''}
            className="rounded border border-rule px-2 py-0.5 text-muted hover:border-ink hover:text-ink aria-pressed:border-ink aria-pressed:text-ink aria-pressed:bg-sunk">
            Any time
          </button>
        </span>
      </fieldset>
      {needCode && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
          <label className="space-y-1 text-sm">
            <span className="block font-medium">Access code</span>
            <input name="code" type="password" value={code} onChange={(e) => setCode(e.target.value)} required minLength={8} maxLength={128}
              autoComplete="off" spellCheck={false}
              className="w-64 rounded border border-rule bg-panel px-3 py-1.5 font-mono" />
          </label>
          <p className="pb-1.5 text-xs text-muted">{codeHint}</p>
        </div>
      )}
      <details className="text-sm text-muted">
        <summary className="cursor-pointer">For reviewers: simulate a fault</summary>
        <label htmlFor="simulate" className="mt-2 block">Fault to simulate</label>
        <p id="simulate-hint" className="text-xs">
          The three failures stop before any paid search. The worker crash runs the task, kills its worker once, and should recover a few minutes later.
        </p>
        <select id="simulate" aria-describedby="simulate-hint" value={simulate} onChange={(e) => setSimulate(e.target.value as '' | SimulatedFailure)}
          className="mt-1 rounded border border-rule bg-panel px-2 py-1">
          {SIMULATE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </details>
      <div className="flex items-center gap-4">
        <button type="submit" disabled={busy || length < QUESTION_MIN || (needCode && code.trim().length < 8)}
          className="rounded bg-ink px-4 py-2 text-sm font-medium text-paper hover:bg-ink/85 disabled:opacity-40">
          {busy ? 'Submitting…' : 'Research this'}
        </button>
        <span className="text-xs text-faint">Ctrl + Enter to submit · a task takes a few minutes</span>
      </div>
      {error && <p id="submit-error" role="alert" className="rounded border border-fail bg-fail-soft p-3 text-sm text-fail">{error}</p>}
    </form>
  );
}
