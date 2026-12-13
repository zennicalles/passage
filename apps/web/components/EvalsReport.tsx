// The /evals page body: how we measured the system, read from the evals package's site file.
// A section that has not been measured is null and says so; it never shows a number.
import type { EvalsSite } from 'evals/site';
import { dayDate, pct, pts, usd } from '@/lib/evals-format';
import { STOP_REASON_LABEL } from '@/lib/labels';
import type { StopReason } from '@/lib/contract';
import { BlindReaders, ExpertReview, HarnessSection, JudgeCandidates, OutsideSection, RawOutputs, type RunFile } from './EvalsCompare';

type Retrieval = NonNullable<EvalsSite['retrieval']>;
/** The arms the evals site file can hold; the labels below cover more, so evals can add an arm without a web change. */
type Arm = keyof Retrieval['arms'] & string;
interface ArmLabel { name: string; detail: string }

// The one improvement is named-study search, from the plan and from the first round's sources,
// behind one switch. "off" and "on" are the same pipeline with the switch off and on.
const LABELS = {
  baseline: { name: 'One plain search', detail: 'the question sent to Valyu search as asked' },
  off: { name: 'Pipeline, named-study search off', detail: 'planned searches across sources, no searches by study name' },
  control: { name: 'Extra searches, not by name', detail: 'the same number of extra searches, worded as ordinary queries' },
  on: { name: 'Pipeline with named-study search', detail: 'also searches by name for the studies the plan and the first sources name' },
  loop: { name: 'Model loop, one search tool', detail: 'an alternative design measured for comparison: a model chooses every search; not in the product' },
} satisfies Record<string, ArmLabel>;
export const ARM_LABEL: Record<Arm, ArmLabel> = LABELS;
const ARM_ORDER = Object.keys(LABELS) as Arm[];

/** A task outcome code ("complete_partial") in the words the task page uses for it. */
function outcomeWords(code: string): string {
  return STOP_REASON_LABEL[code as StopReason] ?? code.replaceAll('_', ' ');
}

/** A section's heading, what it asks, and the site file's note for it (a plain fact about how it was run), if any. */
function SectionHead({ id, title, note, children }: { id: string; title: string; note?: string; children?: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <h2 id={id} className="font-serif text-xl">{title}</h2>
      {children && <p className="max-w-prose text-sm text-muted">{children}</p>}
      {note && <p data-note={id} className="max-w-prose text-sm text-muted">{note}</p>}
    </div>
  );
}

/** Supporting detail, closed until asked for: what it shows in one sentence, and where the full account is.
 *  Nothing is removed from the page, so every number stays checkable; the open sections carry the results. */
function Folded({ title, shows, docs, children }: { title: string; shows: string; docs: string; children: React.ReactNode }) {
  return (
    <details data-folded className="group rounded-lg border border-rule px-3 py-2 text-sm">
      <summary className="cursor-pointer list-none">
        <span aria-hidden className="inline-block text-faint transition-transform group-open:rotate-90">›</span>{' '}
        <span className="font-medium">{title}</span>
        <span className="mt-0.5 block text-xs text-muted">{shows} Full account: docs/evaluation.md, {docs}.</span>
      </summary>
      <div className="mt-3 space-y-3">{children}</div>
    </details>
  );
}

/** A dot with its 95% range on a 0–100% track. Emphasised for the arm the page is about. */
function RangeTrack({ value, range, strong, label }: { value: number; range: [number, number]; strong: boolean; label: string }) {
  const [lo, hi] = range;
  return (
    <div className="relative h-5" role="img" aria-label={`${label}: ${pct(value)}, 95% range ${pct(lo)} to ${pct(hi)}`} title={`${pct(value)} (95% range ${pct(lo)}–${pct(hi)})`}>
      <div className="absolute inset-x-0 top-1/2 h-px bg-rule" />
      {[0.25, 0.5, 0.75].map((t) => <div key={t} className="absolute top-1 h-3 w-px bg-rule" style={{ left: `${t * 100}%` }} />)}
      <div className={`absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full ${strong ? 'bg-accent' : 'bg-faint'}`} style={{ left: `${lo * 100}%`, width: `${Math.max(0.5, (hi - lo) * 100)}%` }} />
      <div className={`absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-paper ${strong ? 'bg-accent' : 'bg-muted'}`} style={{ left: `${value * 100}%` }} />
    </div>
  );
}

function ArmsTable({ retrieval }: { retrieval: Retrieval }) {
  const arms = ARM_ORDER.filter((a) => retrieval.arms[a]);
  // On a phone the table keeps its columns and scrolls sideways in its own box, as the other tables here do.
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-sm">
        <caption className="sr-only">Expected studies found, per way of searching</caption>
        <thead className="text-left text-xs text-muted">
          <tr><th className="py-1 font-normal">Way of searching</th><th className="w-[40%] py-1 font-normal">Share of expected studies found <span className="whitespace-nowrap">(0–100%)</span></th><th className="py-1 text-right font-normal">Found</th><th className="whitespace-nowrap py-1 pl-6 text-right font-normal">Cost / question</th><th className="py-1 pl-6 text-right font-normal">Time</th></tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {arms.map((a) => {
            const s = retrieval.arms[a]!;
            return (
              <tr key={a} data-arm={a}>
                <th scope="row" className="py-2 pr-3 text-left font-normal"><span className={a === 'on' ? 'font-semibold' : ''}>{ARM_LABEL[a].name}</span><br /><span className="text-xs text-muted">{ARM_LABEL[a].detail}</span></th>
                <td className="py-2 pr-3"><RangeTrack value={s.recall} range={s.range} strong={a === 'on'} label={ARM_LABEL[a].name} /></td>
                <td className="py-2 text-right font-mono">{pct(s.recall)}<br /><span className="text-xs text-muted">{s.found}/{s.total}</span></td>
                <td className="whitespace-nowrap py-2 pl-6 text-right font-mono">{usd(s.meanCostUsd)}</td>
                <td className="whitespace-nowrap py-2 pl-6 text-right font-mono">{s.meanSecs.toFixed(0)} s</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Paired differences on one symmetric axis around zero, with the noise floor (same arm run twice) shaded behind. */
function Comparisons({ retrieval }: { retrieval: Retrieval }) {
  const { comparisons, noiseFloor } = retrieval;
  if (comparisons.length === 0) return null;
  const extent = Math.max(0.1, ...comparisons.flatMap((c) => c.range.map(Math.abs)), ...(noiseFloor ? noiseFloor.range.map(Math.abs) : []));
  const at = (x: number) => `${((x + extent) / (2 * extent)) * 100}%`;
  const verdict = (c: Retrieval['comparisons'][number]) =>
    c.verdict === 'cannot_tell' ? `The range includes zero: ${c.nQuestions} questions cannot tell these two apart`
      : `${ARM_LABEL[c.verdict === 'b_higher' ? c.b : c.a].name} found more`;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Paired by question: the difference, with its 95% range</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <caption className="sr-only">Differences in share of expected studies found</caption>
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="py-1 pr-3 text-left font-normal">Second way vs first</th>
              <th scope="col" className="py-1 pr-3 font-normal">
                <div className="relative flex h-4 justify-between font-mono text-[0.6875rem]">
                  <span>{pts(-extent)}</span>
                  <span className="absolute -translate-x-1/2" style={{ left: at(0) }}>0</span>
                  <span>{pts(extent)}</span>
                </div>
              </th>
              <th scope="col" className="py-1 text-right font-normal">Difference</th>
              <th scope="col" className="py-1 pl-4 text-left font-normal">What it shows</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {comparisons.map((c) => (
              <tr key={`${c.a}-${c.b}`} data-verdict={c.verdict}>
                <th scope="row" className="w-[26%] py-2 pr-3 text-left font-normal">{ARM_LABEL[c.b].name} <span className="text-muted">vs</span> {ARM_LABEL[c.a].name}</th>
                <td className="w-[30%] min-w-[10rem] py-2 pr-3">
                  <div className="relative h-5" role="img" aria-label={`${pts(c.diff)}, 95% range ${pts(c.range[0])} to ${pts(c.range[1])}`} title={`${pts(c.diff)} (95% range ${pts(c.range[0])} to ${pts(c.range[1])}, p = ${c.p.toFixed(3)})`}>
                    {noiseFloor && <div className="absolute inset-y-0 bg-rule/60" style={{ left: at(noiseFloor.range[0]), right: `calc(100% - ${at(noiseFloor.range[1])})` }} />}
                    <div className="absolute inset-x-0 top-1/2 h-px bg-rule" />
                    <div className="absolute inset-y-0 w-px bg-muted" style={{ left: at(0) }} />
                    <div className="absolute top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-ink/45" style={{ left: at(c.range[0]), right: `calc(100% - ${at(c.range[1])})` }} />
                    <div className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-paper" style={{ left: at(c.diff) }} />
                  </div>
                </td>
                <td className="whitespace-nowrap py-2 text-right font-mono">{pts(c.diff)}<span className="block text-xs text-muted">{pts(c.range[0])} to {pts(c.range[1])}</span></td>
                <td className="py-2 pl-4 text-muted">{verdict(c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        Each bar is a 95% range; the dot is the difference measured. Left of zero: the second way found fewer. {noiseFloor && <>Shaded: how far the same way of searching moves when simply run twice ({pts(noiseFloor.diff)}, range {pts(noiseFloor.range[0])} to {pts(noiseFloor.range[1])}). </>}
        A range that crosses zero is a result: these questions cannot show a difference, though there may be one.
      </p>
    </div>
  );
}

/** Where the improvement's finds came from, shown as detail inside the one improvement. */
function Origins({ retrieval }: { retrieval: Retrieval }) {
  const o = retrieval.onOrigins;
  if (!o || o.found === 0) return null;
  return (
    <p data-origins className="text-sm text-muted">
      Of the {o.found} key studies the pipeline with named-study search found, {o.plan} came back from a search by a
      name the plan gave, {o.followUp} from a search by a name the first sources gave, and {o.onlyOrdinary} only from
      ordinary searches. A study can come back from more than one kind of search, so these need not add up.
    </p>
  );
}

function FollowUpFinds({ retrieval }: { retrieval: Retrieval }) {
  const finds = retrieval.foundOnlyByFollowUp;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Studies found only by searching for a name the sources gave</h3>
      {finds.length === 0 ? <p className="text-sm text-muted">None in this run.</p> : (
        <ul className="space-y-3">
          {finds.map((f) => (
            <li key={`${f.question}-${f.study}`} className="border-l-2 border-accent pl-3 text-sm">
              <p><span className="font-medium">{f.study}</span> <span className="text-muted">for</span> <q className="font-serif">{f.question}</q></p>
              <p className="text-muted">Named in a source: <q className="font-serif text-ink">{f.namedIn}</q></p>
              <p className="text-muted">Then searched for <span className="font-mono text-ink">{f.searchedFor}</span></p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PerQuestion({ retrieval }: { retrieval: Retrieval }) {
  const arms = ARM_ORDER.filter((a) => retrieval.arms[a]);
  return (
    <details data-folded className="text-sm">
      <summary className="cursor-pointer text-muted">
        Every question ({retrieval.perQuestion.length}), with what each way of searching found and cost
        <span className="block text-xs">Full account: docs/evaluation.md, “Retrieval on the held-out questions”.</span>
      </summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full">
          <thead className="text-left text-xs text-muted"><tr><th className="py-1 pr-3 font-normal">Question</th>{arms.map((a) => <th key={a} className="py-1 pr-3 text-right font-normal">{ARM_LABEL[a].name}</th>)}</tr></thead>
          <tbody className="divide-y divide-rule">
            {retrieval.perQuestion.map((q) => (
              <tr key={q.id}>
                <td className="py-1.5 pr-3"><span className="font-mono text-xs text-muted">{q.id} · {q.kind}{q.split === 'heldOut' ? ' · held out' : ''}</span><br />{q.question}</td>
                {arms.map((a) => { const r = q.arms[a]; return <td key={a} className="py-1.5 pr-3 text-right font-mono" title={r ? `${usd(r.costUsd)}, ${r.secs.toFixed(0)} s` : undefined}>{r ? `${r.found}/${r.total}` : '—'}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Judge({ judge }: { judge: NonNullable<EvalsSite['judge']> }) {
  return (
    <div className="space-y-3">
      <table className="w-full text-sm">
        <caption className="sr-only">Planted faults the checker caught</caption>
        <thead className="text-left text-xs text-muted"><tr><th className="py-1 font-normal">Planted fault</th><th className="w-[40%] py-1 font-normal">Caught <span className="whitespace-nowrap">(0–100%)</span></th><th className="py-1 text-right font-normal">Caught</th><th className="py-1 text-right font-normal">As “partly”</th></tr></thead>
        <tbody className="divide-y divide-rule">
          {[...judge.misses.map((m) => ({ ...m, label: m.faultType.replaceAll('_', ' '), pooled: false })), { ...judge.pooled, label: 'All planted faults', faultType: 'pooled', unsure: undefined, pooled: true }].map((m) => (
            <tr key={m.faultType} className={m.pooled ? 'font-semibold' : ''}>
              <th scope="row" className="py-2 pr-3 text-left font-normal capitalize">{m.label}</th>
              <td className="py-2 pr-3"><RangeTrack value={m.rate} range={m.range} strong={m.pooled} label={m.label} /></td>
              <td className="py-2 text-right font-mono">{m.k}/{m.n}</td>
              <td className="py-2 text-right font-mono">{m.unsure ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted">As “partly”: of the faults caught, how many the checker marked as partly supported rather than not supported. Both count as caught.</p>
      <p className="text-sm text-muted">
        {judge.handCheck && <>Checked by hand ({judge.handCheck.checkedBy}): {judge.handCheck.flagsWrong.k} of {judge.handCheck.flagsWrong.n} flags were wrong; {judge.handCheck.passesWrong.k} of {judge.handCheck.passesWrong.n} passes were wrong. </>}
        It flagged {judge.falseAlarms.k} of {judge.falseAlarms.n} clean sentences by mistake ({pct(judge.falseAlarms.rate)}, range {pct(judge.falseAlarms.range[0])}–{pct(judge.falseAlarms.range[1])}).
        {judge.selfAgreement && (
          <> Run {judge.selfAgreement.runs} times on the same sentences, it changed its verdict on {judge.selfAgreement.changed.k} of {judge.selfAgreement.changed.n} ({pct(judge.selfAgreement.changed.rate)}, range {pct(judge.selfAgreement.changed.range[0])}–{pct(judge.selfAgreement.changed.range[1])}), so the verdict that counts is the {judge.selfAgreement.verdictCounted}.</>
        )}
        Quotes the checker gave that were not in the passage: {judge.invalidQuotes.k} of {judge.invalidQuotes.n}. Checker model: <span className="font-mono">{judge.model}</span>.
      </p>
      <Folded title="How the checker model was chosen" docs="“The citation checker”"
        shows="Candidate models scored on the same planted faults and clean sentences, with the one chosen and why.">
        <JudgeCandidates judge={judge} />
      </Folded>
    </div>
  );
}

export function EvalsReport({ site, runFiles = null }: { site: EvalsSite; runFiles?: RunFile[] | null }) {
  const { retrieval, judge, rubric } = site;
  // A section shows only once it has a result: nothing on this page waits for a run that has not happened.
  const note = (id: string) => site.notes?.[id];
  return (
    <article className="space-y-10">
      {site.placeholder && (
        <p role="note" className="card p-3 text-sm"><strong>Layout preview.</strong> The numbers on this page are invented; no evaluation wrote them.</p>
      )}
      <header className="space-y-2">
        <h1 className="font-serif text-3xl">How we know it works</h1>
        <p className="max-w-prose text-muted">
          {site.questionSet.nQuestions} questions ({site.questionSet.nDev} used while building, {site.questionSet.nHeldOut} held back until the end), each with the
          studies a good answer should find, written before any run: {site.questionSet.nStudies} studies, of which {site.questionSet.nReachable} are in the
          sources the system can search.
        </p>
        {!site.placeholder && (
          <p className="text-xs text-faint">
            Measured {dayDate(site.ranAt.slice(0, 10))} on the code tagged <span className="font-mono">record/{site.commit.slice(0, 7)}</span>,
            an earlier state kept in the repository (docs/evaluation.md explains the tags).
          </p>
        )}
      </header>

      {retrieval && (
        <section aria-labelledby="retrieval" className="space-y-5">
          <SectionHead id="retrieval" note={note('retrieval')} title="Does it find the studies that matter?">
            Four ways of searching in the product's design, run on the same questions, and a model loop measured beside them for
            comparison. The question is whether aiming the extra searches at studies the sources name finds more than the same
            number of extra searches that are not aimed.
          </SectionHead>
          <ArmsTable retrieval={retrieval} />
          <Comparisons retrieval={retrieval} />
          <Origins retrieval={retrieval} />
          <FollowUpFinds retrieval={retrieval} />
          <PerQuestion retrieval={retrieval} />
        </section>
      )}

      {judge && (
        <section aria-labelledby="judge" className="space-y-5">
          <SectionHead id="judge" note={note('judge')} title="Does the checker catch wrong claims?">
            We plant faults in correct reports (a flipped finding, a changed number, a claim the passage does not make) and count how many the checker flags.
          </SectionHead>
          <Judge judge={judge} />
        </section>
      )}

      {site.blindReaders && (
        <section aria-labelledby="readers" className="space-y-3">
          <SectionHead id="readers" note={note('blindReaders')} title="Do independent readers agree with the checker?">
            Planted faults are artificial, so real sentences from real reports were also read blind.
          </SectionHead>
          <Folded title="The readers’ agreement figures" docs="“The reports on the held-out questions”"
            shows="How often two blind model readers agreed (with kappa), and how the checker compared with their settled labels.">
            <BlindReaders readers={site.blindReaders} />
          </Folded>
        </section>
      )}

      {rubric && (
        <section aria-labelledby="rubric" className="space-y-3">
          <SectionHead id="rubric" note={note('rubric')} title="Are the reports good answers?">Each report scored against criteria written with its question.</SectionHead>
          <p className="text-sm">Mean score <span className="font-mono">{pct(rubric.meanScore)}</span> (95% range {pct(rubric.range[0])}–{pct(rubric.range[1])}), reports of about {Math.round(rubric.meanReportChars / 100) * 100} characters. Scored by <span className="font-mono">{rubric.judgeModel}</span>.</p>
        </section>
      )}

      {site.harness && (
        <section aria-labelledby="harness" className="space-y-5">
          <SectionHead id="harness" note={note('harness')} title="Would an agent loop do better than a fixed pipeline?">
            The same questions through a fixed pipeline and through agent loops with one tool and with several, with a smaller and a larger model writing.
          </SectionHead>
          <Folded title="The harness comparison" docs="“Retrieval on the held-out questions”"
            shows="Scores for each pipeline and writer on the same questions, and the paired differences between them.">
            <HarnessSection harness={site.harness} />
          </Folded>
        </section>
      )}

      {site.outside && (
        <section aria-labelledby="outside" className="space-y-5">
          <SectionHead id="outside" note={note('outside')} title="Against Valyu’s own research product">
            An outside reference point, not a contest: a different product built for a broader job.
          </SectionHead>
          <OutsideSection outside={site.outside} />
        </section>
      )}

      {site.expertReview && (
        <section aria-labelledby="review" className="space-y-3">
          <SectionHead id="review" note={note('expertReview')} title="What a domain reviewer objects to" />
          <ExpertReview review={site.expertReview} />
        </section>
      )}

      {site.reliability.length > 0 && (
        <section aria-labelledby="reliability" className="space-y-3">
          <SectionHead id="reliability" note={note('reliability')} title="Does it survive faults?">Faults injected into a running system, and what it did.</SectionHead>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead className="text-left text-xs text-muted"><tr><th className="py-1 font-normal">Fault</th><th className="py-1 font-normal">Expected</th><th className="py-1 font-normal">Happened</th><th className="py-1 font-normal">Result</th></tr></thead>
              <tbody className="divide-y divide-rule">
                {site.reliability.map((r) => (
                  <tr key={r.fault} data-passed={r.passed}>
                    <td className="py-1.5 pr-3 font-mono text-xs">{r.fault.replaceAll('_', ' ')}</td>
                    <td className="py-1.5 pr-3">{outcomeWords(r.expected)}</td>
                    <td className="py-1.5 pr-3">{r.got ? outcomeWords(r.got) : <span className="text-faint">{r.fired ? 'nothing recorded' : 'fault did not fire'}</span>}</td>
                    <td className="py-1.5">{r.passed ? '✓ Passed' : <><span aria-hidden className="alert-dot" />Failed</>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="cost" className="space-y-3">
        <SectionHead id="cost" note={note('cost')} title="What it costs" />
        <p className="text-sm">
          {site.cost.perTaskMeanUsd != null && <>A question costs <span className="font-mono">{usd(site.cost.perTaskMeanUsd)}</span> on average, at most <span className="font-mono">{usd(site.cost.perTaskMaxUsd ?? site.cost.perTaskMeanUsd)}</span>.</>}{' '}
          {site.cost.spentAsOf ? `As of ${dayDate(site.cost.spentAsOf)}, this evaluation had spent ` : 'This evaluation run spent '}<span className="font-mono">{usd(site.cost.runValyuUsd)}</span> on search and <span className="font-mono">{usd(site.cost.runModelUsd)}</span> on the model.
        </p>
      </section>

      {(site.runsUrl || site.rerun) && (
        <section aria-labelledby="raw" className="space-y-3">
          <SectionHead id="raw" title="Raw outputs and how to rerun" />
          <RawOutputs runsUrl={site.runsUrl} rerun={site.rerun} files={runFiles} />
        </section>
      )}

      <section aria-labelledby="limits" className="space-y-3">
        <SectionHead id="limits" title="What these numbers do not show" />
        <ul className="max-w-prose list-disc space-y-1 pl-5 text-sm">{site.limits.map((l) => <li key={l}>{l}</li>)}</ul>
      </section>
    </article>
  );
}
