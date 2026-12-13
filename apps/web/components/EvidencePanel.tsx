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
  /** Trial names by registry number, so a linked paper's card can name its trial. */
  trialNames?: Map<string, string>;
  /** Move keyboard focus to the panel: only when the reader opened it, never on page load. */
  takeFocus: boolean;
  onClose: () => void;
  onJumpToNextCitation: () => void;
  /** "source 1 of 13", from the report's own Sources list. */
  sourceLabel?: string;
}

export function EvidencePanel({ passageId, hit, citedCount, asOf, trialNames, takeFocus, onClose, onJumpToNextCitation, sourceLabel }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (takeFocus) heading.current?.focus(); }, [passageId, takeFocus]);

  return (
    <aside aria-label="Evidence" className="card space-y-5 p-5 shadow-[var(--shadow-lift)]">
      <div className="flex items-baseline justify-between gap-3">
        <h2 ref={heading} tabIndex={-1} className="label">
          Evidence <span className="font-mono text-ink">{passageId}</span>
          {sourceLabel && <> · <span className="text-ink">{sourceLabel}</span></>}
        </h2>
        <button type="button" onClick={onClose} className="text-sm text-muted hover:text-ink" aria-label="Close evidence (Esc)">Close ✕</button>
      </div>

      {!hit ? (
        <p role="alert" className="rounded-lg border border-rule-strong p-3 text-sm text-ink"><span aria-hidden className="alert-dot" />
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
          <SourceCard source={hit.source} asOf={asOf} trial={hit.source.trialNctId ? trialNames?.get(hit.source.trialNctId) : undefined} />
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
      <blockquote data-passage-text={hit.passage.id} className="rounded-r-lg border-l-2 border-gold bg-accent-soft py-3 pl-4 pr-3 text-ink">
        <span className="mr-1 rounded-full bg-ink px-1.5 py-px align-[0.15em] font-sans text-[0.6875rem] font-semibold text-on-ink">{hit.passage.id}</span>{' '}
        {passageForReading(hit.passage.text)}
      </blockquote>
      {after && <p className="line-clamp-3 text-faint" title={passageForReading(after.text)}><span className="font-mono text-xs">{after.id}</span> {passageForReading(after.text)}</p>}
    </div>
  );
}
