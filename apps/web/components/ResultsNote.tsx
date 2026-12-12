// Whether a trial's results are posted, in words. "None posted" is the one that matters to a reader checking evidence.
import { shortDate, type TrialResults } from '@/lib/evidence-table';

export function ResultsNote({ results }: { results?: TrialResults }) {
  if (!results) return <span className="text-faint">—</span>;
  switch (results.kind) {
    case 'posted':
      return <span>Posted {shortDate(results.date)}</span>;
    case 'none':
      return (
        <span data-results="none" className="text-ink"><span aria-hidden className="alert-dot" />
          None posted{results.monthsSinceCompletion !== undefined ? `, ${results.monthsSinceCompletion} months after it ended` : ''}
        </span>
      );
    case 'not_due':
      return <span className="text-muted">Not yet due</span>;
    case 'unknown':
      return <span className="text-faint">Not stated</span>;
  }
}
