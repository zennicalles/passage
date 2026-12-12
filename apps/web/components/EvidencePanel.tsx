'use client';

// Beside the report: the exact passage a citation points at, the passages around it, and its source.
import { useEffect, useRef } from 'react';
import { neighbours, passageForReading, type PassageHit } from '@/lib/evidence';
import { SourceCard } from './SourceCard';

interface Props {
  passageId: string;
  hit?: PassageHit;
  citedCount: number;
  /** When the report was made, for "months since it ended". */
  asOf: Date;
  /** Move keyboard focus to the panel: only when the reader opened it, never on page load. */
  takeFocus: boolean;
  onClose: () => void;
  onJumpToNextCitation: () => void;
}

export function EvidencePanel({ passageId, hit, citedCount, asOf, takeFocus, onClose, onJumpToNextCitation }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (takeFocus) heading.current?.focus(); }, [passageId, takeFocus]);

  return (
    <aside aria-label="Evidence" className="space-y-5 rounded-lg border border-rule bg-panel p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 ref={heading} tabIndex={-1} className="label">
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
            {citedCount > 1 && <button type="button" onClick={onJumpToNextCitation} className="text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-current">Next place ↓</button>}
          </p>
          <hr className="border-rule" />
          <SourceCard source={hit.source} asOf={asOf} />
        </>
      )}
    </aside>
  );
}

function PassageText({ hit }: { hit: PassageHit }) {
  const { before, after } = neighbours(hit);
  return (
    <div className="space-y-2 font-serif text-[0.95rem] leading-relaxed [overflow-wrap:anywhere]">
      {before && <p className="line-clamp-3 text-faint" title={passageForReading(before.text)}><span className="font-mono text-xs">{before.id}</span> {passageForReading(before.text)}</p>}
      <blockquote data-passage-text={hit.passage.id} className="rounded-r border-l-2 border-accent bg-accent-soft py-2.5 pl-3.5 pr-3 text-ink">
        <span className="font-mono text-xs text-accent">{hit.passage.id}</span> {passageForReading(hit.passage.text)}
      </blockquote>
      {after && <p className="line-clamp-3 text-faint" title={passageForReading(after.text)}><span className="font-mono text-xs">{after.id}</span> {passageForReading(after.text)}</p>}
    </div>
  );
}
