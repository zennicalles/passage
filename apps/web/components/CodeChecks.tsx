// What code (not a model) checked in the finished report: every citation resolves to a stored passage,
// and every number in a sentence appears in a passage it cites. Flags are shown, not hidden.
import type { TaskView } from '@/lib/contract';

export function CodeChecks({ report, onPassage }: { report: NonNullable<TaskView['report']>; onPassage: (id: string) => void }) {
  const { cited, resolved } = report.citationCheck;
  const allResolve = cited === resolved;
  return (
    <section aria-label="Code checks" className="space-y-2 rounded border border-rule p-4 text-sm">
      <h2 className="label">Checked by code</h2>
      <p className={allResolve ? 'text-ok' : 'text-fail'}>
        {allResolve ? '✓' : '⚠'} {resolved} of {cited} citations point to a stored passage.
      </p>
      {report.numbersNotFound.length === 0 ? (
        <p className="text-ok">✓ Every number in the report appears in a passage it cites.</p>
      ) : (
        <div className="space-y-1">
          <p className="text-warn">⚠ {report.numbersNotFound.length} number{report.numbersNotFound.length === 1 ? '' : 's'} not found in the cited passage:</p>
          <ul className="space-y-2">
            {report.numbersNotFound.map((n) => (
              <li key={`${n.sentenceIndex}-${n.number}`} className="rounded bg-warn-soft p-2">
                <q className="font-serif">{n.sentence}</q>{' '}
                <span className="text-muted">— <span className="font-mono">{n.number}</span> is not in{' '}
                  {n.passageIds.map((id, i) => (
                    <span key={id}>{i > 0 && ', '}<button type="button" onClick={() => onPassage(id)} className="font-mono text-accent underline">{id}</button></span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {report.writerFallback === 'effort_low' && (
        <p data-writer-fallback className="text-muted">
          The first draft ran past the length limit, so this report is a shorter rewrite written with less reasoning time. Its sentences go through the same citation and number checks.
        </p>
      )}
      {report.trialFlags && report.trialFlags.length > 0 && (
        <div className="space-y-1" data-trial-flags>
          <p className="text-warn">⚠ {report.trialFlags.length} sentence{report.trialFlags.length === 1 ? ' names a trial but cites' : 's name a trial but cite'} neither its registry record nor a paper linked to it:</p>
          <ul className="space-y-2">
            {report.trialFlags.map((f) => (
              <li key={`${f.sentenceIndex}-${f.nctId}`} className="rounded bg-warn-soft p-2">
                <q className="font-serif">{f.sentence}</q>{' '}
                <span className="text-muted">— names <span className="font-mono">{f.nctId}</span>; cites{' '}
                  {f.passageIds.length === 0 ? 'nothing' : f.passageIds.map((id, i) => (
                    <span key={id}>{i > 0 && ', '}<button type="button" onClick={() => onPassage(id)} className="font-mono text-accent underline">{id}</button></span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted">
        These checks show that each citation points to a stored passage and that its numbers appear there. They are not
        proof that the passage supports the sentence: open it and judge.
      </p>
    </section>
  );
}
