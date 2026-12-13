'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { SimulatedFailure } from '@/lib/contract';
import { rangeFromYears } from '@/lib/date-range';
import { ACCESS_HINT } from '@/lib/product';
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
    if (result.needsCode) setNeedCode(true);
    setError(result.message);
  }

  const length = question.trim().length;
  return (
    <form onSubmit={onSubmit} className="space-y-3" aria-describedby={error ? 'submit-error' : undefined}>
      <label htmlFor="question" className="block text-sm font-semibold">Research question</label>
      {needCode && <p data-code-note className="text-xs text-muted">Asking needs the access code that came with this link; the finished examples are open to everyone.</p>}
      <div className="card flex flex-col gap-2 rounded-2xl p-2 focus-within:border-ink">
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
        className="w-full resize-y rounded-xl bg-transparent px-3 pt-2 font-serif text-[1.1875rem] leading-relaxed placeholder:text-faint focus:outline-none"
      />
        <div className="flex flex-wrap items-center justify-between gap-3 pl-3">
          <span className="text-xs text-muted">Ctrl + Enter to submit · a report usually takes 1 to 3 minutes</span>
          <button type="submit" disabled={busy || length < QUESTION_MIN || (needCode && code.trim().length < 8)} className="btn btn-primary">
            {busy ? 'Submitting…' : 'Research this'}
          </button>
        </div>
      </div>
      {needCode && (
        <div data-code-field className="flex flex-wrap items-end gap-x-4 gap-y-1">
          <label className="space-y-1 text-sm">
            <span className="block font-medium">Access code</span>
            <input name="code" type="password" value={code} onChange={(e) => setCode(e.target.value)} required minLength={8} maxLength={128}
              autoComplete="off" spellCheck={false} aria-describedby="code-hint"
              className="w-64 rounded-full border border-rule-strong bg-panel px-4 py-1.5 font-mono" />
          </label>
          <p id="code-hint" className="max-w-[26rem] pb-1.5 text-xs text-muted">{codeHint ?? ACCESS_HINT}</p>
        </div>
      )}
      {examples.length > 0 && (
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="text-muted">Try:</span>
          {examples.map((q) => (
            <button key={q} type="button" onClick={() => { setQuestion(q); idempotencyKey.current = ''; }}
              className="chip">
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
            aria-label="From year" className="w-[4.5rem] rounded-full border border-rule-strong bg-panel px-3 py-1 font-mono" />
        </label>
        <label className="inline-flex items-center gap-1.5">
          <span className="text-muted">to</span>
          <input name="toYear" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="now" value={toYear}
            onChange={(e) => { setToYear(e.target.value); idempotencyKey.current = ''; }}
            aria-label="To year" className="w-[4.5rem] rounded-full border border-rule-strong bg-panel px-3 py-1 font-mono" />
        </label>
        <span className="flex gap-1.5">
          {[2, 5].map((n) => (
            <button key={n} type="button" onClick={() => { setFromYear(String(thisYear - n + 1)); setToYear(''); idempotencyKey.current = ''; }}
              aria-pressed={fromYear === String(thisYear - n + 1) && toYear === ''}
              className="btn btn-ghost btn-small">
              Last {n} years
            </button>
          ))}
          <button type="button" onClick={() => { setFromYear(''); setToYear(''); idempotencyKey.current = ''; }}
            aria-pressed={fromYear === '' && toYear === ''}
            className="btn btn-ghost btn-small">
            Any time
          </button>
        </span>
      </fieldset>
      <details className="text-sm text-muted">
        <summary className="cursor-pointer">For reviewers: simulate a fault</summary>
        <label htmlFor="simulate" className="mt-2 block">Fault to simulate</label>
        <p id="simulate-hint" className="text-xs">
          The three failures stop before any paid search. The worker crash runs the task, kills its worker once, and should recover a few minutes later.
        </p>
        <select id="simulate" aria-describedby="simulate-hint" value={simulate} onChange={(e) => setSimulate(e.target.value as '' | SimulatedFailure)}
          className="mt-1 rounded-full border border-rule-strong bg-panel px-3 py-1">
          {SIMULATE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </details>
      {error && <p id="submit-error" role="alert" className="flex items-baseline rounded-lg border border-rule-strong bg-panel p-3 text-sm text-ink"><span aria-hidden className="alert-dot" />{error}</p>}
    </form>
  );
}
