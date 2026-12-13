// What code (not a model) checked in the finished report: every citation resolves to a stored passage,
// and every number in a sentence appears in a passage it cites. Flags are shown, not hidden.
import type { NumberNotFound, TaskView } from '@/lib/contract';

/** One line for a folded "Checked by code": the result, and whether anything needs a look. */
export function codeCheckSummary(report: NonNullable<TaskView['report']>): { text: string; ok: boolean } {
  const { cited, resolved } = report.citationCheck;
  const problems = [
    cited !== resolved && `${cited - resolved} citation${cited - resolved === 1 ? ' points' : 's point'} to no stored passage`,
    report.numbersNotFound.length > 0 && `${report.numbersNotFound.length} number${report.numbersNotFound.length === 1 ? '' : 's'} not found in the cited passage`,
    (report.trialFlags?.length ?? 0) > 0 && `${report.trialFlags!.length} sentence${report.trialFlags!.length === 1 ? ' names' : 's name'} a trial without citing it`,
  ].filter((p): p is string => typeof p === 'string');
  if (problems.length > 0) return { text: problems.join('; '), ok: false };
  return { text: `All ${cited} citations the model wrote point to a stored passage, and every number appears in a passage it cites`, ok: true };
}

export function CodeChecks({ report, onPassage, bare = false, trialNames }: {
  report: NonNullable<TaskView['report']>;
  onPassage: (id: string) => void;
  bare?: boolean;
  /** Trial names by registration number, from the sources' registry records: "RECOVERY, NCT04381936". */
  trialNames?: Map<string, string>;
}) {
  const { cited, resolved } = report.citationCheck;
  const allResolve = cited === resolved;
  return (
    <section aria-label="Code checks" className={bare ? 'space-y-2 text-sm' : 'space-y-2 rounded border border-rule p-4 text-sm'}>
      {!bare && <h2 className="label">Checked by code</h2>}
      <p>
        {allResolve ? '✓ ' : <span aria-hidden className="alert-dot" />}{resolved} of {cited} citations the model wrote point to a stored passage.
      </p>
      {report.numbersNotFound.length === 0 ? (
        <p>✓ Every number the model wrote appears in a passage it cites.</p>
      ) : (
        <div className="space-y-1">
          <p><span aria-hidden className="alert-dot" />{report.numbersNotFound.length} number{report.numbersNotFound.length === 1 ? '' : 's'} not found in the cited passage:</p>
          <ul className="space-y-2">
            {report.numbersNotFound.map((n) => (
              <li key={`${n.sentenceIndex}-${n.number}`} className="rounded-lg border border-rule bg-panel p-2.5">
                <q className="font-serif">{n.sentence}</q>{' '}
                <NumberFlagNote flag={n} onPassage={onPassage} />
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
      {report.writerFallback === 'first_answer' && (
        <p data-writer-fallback="first_answer" className="text-muted">
          The checks asked for a rewrite; the rewrite could not be used, so this is the first answer with its flags.
        </p>
      )}
      {report.trialFlags && report.trialFlags.length > 0 && (
        <div className="space-y-1" data-trial-flags>
          <p><span aria-hidden className="alert-dot" />{report.trialFlags.length} sentence{report.trialFlags.length === 1 ? ' names a trial but cites' : 's name a trial but cite'} neither its registry record nor a paper linked to it:</p>
          <ul className="space-y-2">
            {report.trialFlags.map((f) => (
              <li key={`${f.sentenceIndex}-${f.nctId}`} className="rounded-lg border border-rule bg-panel p-2.5">
                <q className="font-serif">{f.sentence}</q>{' '}
                <span className="text-muted">— names {trialNames?.get(f.nctId) && <>{trialNames.get(f.nctId)}, </>}<span className="font-mono">{f.nctId}</span>; cites{' '}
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
        proof that the passage supports the sentence: open it and judge. Sections written by code from the stored
        records, such as the gaps in the evidence and the sources list, are not counted here.
      </p>
    </section>
  );
}

/** A passage id the reader can open beside the report. */
function PassageLink({ id, onPassage }: { id: string; onPassage: (id: string) => void }) {
  return <button type="button" onClick={() => onPassage(id)} className="font-mono text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-current">{id}</button>;
}

/** Why a number was flagged, in plain words: it belongs to a trial name no cited text gives,
 *  or it sits in another passage of the same source, or it is simply not in the passage cited. Never "in no cited
 *  source": the bare number can appear elsewhere in a cited source beside a different word. */
const LINK_WORDS = new Set(['to', 'and', 'or', 'of', 'in', 'vs', 'versus', 'the', 'a', 'an', 'at', 'for', 'with', 'by', 'from', 'than', 'on', 'was', 'were', 'is', 'are']);

/** The number with the word after it in the flagged sentence ("6 mg" for 6), when that word is not a number itself. */
function inContext(flag: NumberNotFound): string | undefined {
  const at = flag.sentence.indexOf(flag.number);
  if (at === -1) return undefined;
  const after = flag.sentence.slice(at + flag.number.length).match(/^\s?([A-Za-zµμ%][\w/%-]*)/);
  return after && !LINK_WORDS.has(after[1]!.toLowerCase()) ? `${flag.number}${after[0]}` : undefined;
}

export function NumberFlagNote({ flag, onPassage }: { flag: NumberNotFound; onPassage: (id: string) => void }) {
  const one = flag.passageIds.length === 1;
  const cited = (
    <span>({flag.passageIds.map((id, i) => <span key={id}>{i > 0 && ', '}<PassageLink id={id} onPassage={onPassage} /></span>)})</span>
  );
  if (flag.name) {
    return (
      <span data-number-flag="name" className="text-muted">
        — The trial name <span className="font-semibold text-ink">{flag.name}</span> is not in the cited {one ? 'passage or its source’s title' : 'passages or their sources’ titles'} {cited}.
      </span>
    );
  }
  return (
    <span data-number-flag={flag.foundIn ? 'found-in' : 'missing'} className="text-muted">
      — The number <span className="font-mono text-ink">{flag.number}</span>{inContext(flag) && <> (in “{inContext(flag)}”)</>} is not in the {one ? 'passage' : 'passages'} cited {cited}
      {flag.foundIn ? <>; it appears in <PassageLink id={flag.foundIn} onPassage={onPassage} /> of the same source.</> : '.'}
    </span>
  );
}
