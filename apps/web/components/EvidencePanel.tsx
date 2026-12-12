'use client';

// Beside the report: the exact passage a citation points at, the passages around it, and its source.
import { useEffect, useRef } from 'react';
import { neighbours, type PassageHit } from '@/lib/evidence';
import { SourceCard } from './SourceCard';

interface Props {
  passageId: string;
  hit?: PassageHit;
  citedCount: number;
  onClose: () => void;
  onJumpToNextCitation: () => void;
}

export function EvidencePanel({ passageId, hit, citedCount, onClose, onJumpToNextCitation }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [passageId]);

  return (
    <aside aria-label="Evidence" className="space-y-5 rounded border border-rule bg-panel p-4 shadow-sm">
      <div className="flex items-baseline justify-between gap-3">
        <h2 ref={heading} tabIndex={-1} className="text-xs font-semibold uppercase tracking-wider text-muted">
          Evidence <span className="font-mono text-ink">{passageId}</span>
        </h2>
        <button type="button" onClick={onClose} className="text-sm text-muted hover:text-ink" aria-label="Close evidence (Esc)">Close ✕</button>
      </div>

      {!hit ? (
        <p role="alert" className="rounded border border-fail bg-fail-soft p-3 text-sm text-fail">
          Passage {passageId} is not among this report’s sources. The citation cannot be checked.
        </p>
      ) : (
        <>
          <PassageText hit={hit} />
          <p className="text-sm text-muted">
            Cited {citedCount} time{citedCount === 1 ? '' : 's'} in the report.{' '}
            {citedCount > 1 && <button type="button" onClick={onJumpToNextCitation} className="text-accent underline">Next place ↓</button>}
          </p>
          <hr className="border-rule" />
          <SourceCard source={hit.source} />
        </>
      )}
    </aside>
  );
}

function PassageText({ hit }: { hit: PassageHit }) {
  const { before, after } = neighbours(hit);
  return (
    <div className="space-y-2 font-serif text-[0.95rem] leading-relaxed">
      {before && <p className="text-faint"><span className="font-mono text-xs">{before.id}</span> {before.text}</p>}
      <blockquote data-passage-text={hit.passage.id} className="border-l-4 border-accent bg-accent-soft py-2 pl-3 pr-2">
        <span className="font-mono text-xs text-accent">{hit.passage.id}</span> {hit.passage.text}
      </blockquote>
      {after && <p className="text-faint"><span className="font-mono text-xs">{after.id}</span> {after.text}</p>}
    </div>
  );
}
