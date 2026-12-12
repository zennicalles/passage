// One small line icon per source kind, drawn in the text colour. The label beside it carries the meaning;
// the icon only makes kinds quicker to scan.
import type { CardKind } from '@/lib/contract';

const PATHS: Record<CardKind, React.ReactNode> = {
  // a page with lines of text
  paper: <><path d="M4 1.75h5.5L12.25 4.5v9.75H4z" /><path d="M9.5 1.75V4.5h2.75M6 7.5h4M6 9.75h4M6 12h2.5" /></>,
  // the same page, its edge dashed: not yet reviewed
  preprint: <><path d="M4 1.75h5.5L12.25 4.5v9.75H4z" strokeDasharray="1.6 1.4" /><path d="M6 7.5h4M6 9.75h4" /></>,
  // a clipboard: a registered study
  trial: <><path d="M5.25 2.75H3.75v11.5h8.5V2.75h-1.5" /><path d="M5.75 1.75h4.5v2h-4.5zM5.75 8l1.5 1.5 3-3" /></>,
  // a seal with ribbons
  patent: <><circle cx="8" cy="6.25" r="4" /><path d="M5.75 9.6 5 14.25l3-1.5 3 1.5-.75-4.65" /></>,
  // a capsule
  drug_label: <><rect x="1.9" y="5.25" width="12.2" height="5.5" rx="2.75" transform="rotate(-35 8 8)" /><path d="m6.1 5.3 3.8 5.4" /></>,
  // a globe
  web: <><circle cx="8" cy="8" r="6.25" /><path d="M1.75 8h12.5M8 1.75c-2.25 2.4-2.25 10.1 0 12.5M8 1.75c2.25 2.4 2.25 10.1 0 12.5" /></>,
  // stacked records
  other: <><ellipse cx="8" cy="3.75" rx="5" ry="2" /><path d="M3 3.75v8.5c0 1.1 2.25 2 5 2s5-.9 5-2v-8.5M3 8c0 1.1 2.25 2 5 2s5-.9 5-2" /></>,
};

export function KindIcon({ kind, className = '' }: { kind: CardKind; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.25"
      strokeLinecap="round" strokeLinejoin="round" className={`inline-block shrink-0 ${className}`}>
      {PATHS[kind]}
    </svg>
  );
}
