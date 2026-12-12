'use client';

// Design preview only: rendered by the layout when designPreviewEnabled(), never in production.
// Applies ?look= to the page and remembers it while you click around, so the looks can be compared.
import { useEffect, useState } from 'react';

export const LOOKS = [
  { id: 'serif', label: 'Serif report' },
  { id: 'sans', label: 'All sans' },
  { id: 'mono', label: 'Black and white' },
] as const;
type Look = (typeof LOOKS)[number]['id'];
const isLook = (v: string | null): v is Look => LOOKS.some((l) => l.id === v);

export function LookPreview() {
  const [look, setLook] = useState<Look>('serif');
  useEffect(() => {
    const fromQuery = new URLSearchParams(location.search).get('look');
    const stored = sessionStorage.getItem('look');
    const chosen = isLook(fromQuery) ? fromQuery : isLook(stored) ? stored : 'serif';
    setLook(chosen);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.look = look;
    sessionStorage.setItem('look', look);
  }, [look]);
  return (
    <div role="group" aria-label="Design preview" className="fixed bottom-3 right-3 z-50 flex items-center gap-1 rounded-full border border-rule-strong bg-panel px-2 py-1 text-xs shadow-sm">
      <span className="px-1 text-faint">Look</span>
      {LOOKS.map((l) => (
        <button key={l.id} type="button" aria-pressed={look === l.id} onClick={() => {
          setLook(l.id);
          const url = new URL(location.href);
          url.searchParams.set('look', l.id);
          history.replaceState(null, '', url);
        }} className={`rounded-full px-2 py-0.5 ${look === l.id ? 'bg-ink text-paper' : 'text-muted hover:text-ink'}`}>{l.label}</button>
      ))}
    </div>
  );
}
