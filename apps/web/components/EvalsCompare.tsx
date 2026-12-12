// The /evals sections that compare whole systems: harness against harness, ours against Valyu's own product,
// plus the checker's candidates, the blind readers and one model's expert review.
// Every number is shown with its range; a null is "not measured", never a zero.
import type { EvalsSite } from 'evals/site';
import { metricLabel, pct, pctRange, pts, ptsRange, usd } from '@/lib/evals-format';

type Harness = NonNullable<EvalsSite['harness']>;
type Outside = NonNullable<EvalsSite['outside']>;
type Scores = Harness['rows'][number]['scores'];
type MetricComparison = Harness['comparisons'][number];
type Rate = { k: number; n: number; rate: number; range: [number, number] };

/** The words for an empty cell. A row whose figures wait on the final report shape says so (the site file's `provisional` field). */
export const PENDING_CELL = 'Measured after the report shape is final.';
const NotRun = ({ pending }: { pending?: boolean }) => <span className="text-faint">{pending ? PENDING_CELL : 'not measured'}</span>;

function RateCell({ r, pending }: { r: Rate | null; pending?: boolean }) {
  if (!r) return <NotRun pending={pending} />;
  return (
    <>
      <span className="font-mono text-ink">{pct(r.rate)}</span>
      <span className="block font-mono text-xs text-muted" title="95% range">{pctRange(r.range)} · {r.k}/{r.n}</span>
    </>
  );
}

const SCORE_COLUMNS: { key: keyof Scores | 'cost' | 'time'; head: string; cell: (s: Scores, pending?: boolean) => React.ReactNode }[] = [
  { key: 'studiesFound', head: 'Expected studies found', cell: (s, p) => <RateCell r={s.studiesFound} pending={p} /> },
  { key: 'supportedShare', head: 'Sentences supported', cell: (s, p) => <RateCell r={s.supportedShare} pending={p} /> },
  { key: 'newestEvidence', head: 'Newest key study cited', cell: (s, p) => <RateCell r={s.newestEvidence} pending={p} /> },
  { key: 'rubric', head: 'Rubric met', cell: (s, p) => s.rubric
      ? <><span className="font-mono text-ink">{pct(s.rubric.value)}</span><span className="block font-mono text-xs text-muted" title="95% range">{pctRange(s.rubric.range)}</span></>
      : <NotRun pending={p} /> },
  { key: 'cost', head: 'Mean cost / question', cell: (s, p) => s.meanCostUsd === null ? <NotRun pending={p} /> : <span className="font-mono">{usd(s.meanCostUsd)}</span> },
  { key: 'time', head: 'Mean time', cell: (s, p) => s.meanSecs === null ? <NotRun pending={p} /> : <span className="font-mono">{Math.round(s.meanSecs)} s</span> },
  { key: 'failed', head: 'Failed', cell: (s) => <span className={`font-mono ${s.failed.k > 0 ? 'text-warn' : ''}`}>{s.failed.k}/{s.failed.n}</span> },
];

const FIELD: Record<string, keyof Scores> = { cost: 'meanCostUsd', time: 'meanSecs' };
const isEmpty = (s: Scores, key: string) => s[FIELD[key] ?? (key as keyof Scores)] === null;

/** A row's cells. On a row still waiting for the report shape, neighbouring empty cells become one, said once. */
function cells(s: Scores, pending?: boolean): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  for (let i = 0; i < SCORE_COLUMNS.length; i++) {
    const c = SCORE_COLUMNS[i]!;
    if (pending && isEmpty(s, c.key)) {
      let span = 1;
      while (i + span < SCORE_COLUMNS.length && isEmpty(s, SCORE_COLUMNS[i + span]!.key)) span++;
      out.push(<td key={c.key} colSpan={span} data-pending className="py-2 pr-3 text-center"><NotRun pending /></td>);
      i += span - 1;
    } else {
      out.push(<td key={c.key} className="py-2 pr-3">{c.cell(s, pending)}</td>);
    }
  }
  return out;
}

export function ScoresTable({ caption, rows }: { caption: string; rows: { id: string; label: string; detail?: string; scores: Scores; pending?: boolean }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[48rem] text-sm [font-variant-numeric:tabular-nums]">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-left text-xs text-muted">
          <tr>
            <th scope="col" className="py-1 pr-3 font-normal">System</th>
            {SCORE_COLUMNS.map((c) => <th key={c.key} scope="col" className="py-1 pr-3 font-normal">{c.head}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {rows.map((r) => (
            <tr key={r.id} data-row={r.id} className="align-top">
              <th scope="row" className="py-2 pr-3 text-left font-normal">
                {r.label}
                {r.detail && <span className="block font-mono text-xs text-muted">{r.detail}</span>}
              </th>
              {cells(r.scores, r.pending)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Paired differences, one row per metric and pair, on a shared axis centred on zero. */
export function MetricComparisons({ comparisons, nameOf }: { comparisons: MetricComparison[]; nameOf: (id: string) => string }) {
  if (comparisons.length === 0) return null;
  const extent = Math.max(0.1, ...comparisons.flatMap((c) => c.range.map(Math.abs)));
  const at = (x: number) => `${((x + extent) / (2 * extent)) * 100}%`;
  const verdict = (c: MetricComparison) =>
    c.verdict === 'cannot_tell' ? `The range includes zero: ${c.nQuestions} questions cannot tell these two apart`
      : `${nameOf(c.verdict === 'b_higher' ? c.b : c.a)} higher`;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Paired by question: the difference, with its 95% range</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <caption className="sr-only">Paired differences between systems</caption>
          <tbody className="divide-y divide-rule">
            {comparisons.map((c) => (
              <tr key={`${c.metric}-${c.a}-${c.b}`} data-verdict={c.verdict}>
                <th scope="row" className="w-[30%] py-2 pr-3 text-left font-normal">
                  {nameOf(c.b)} <span className="text-muted">vs</span> {nameOf(c.a)}
                  <span className="block text-xs text-muted">{metricLabel(c.metric)}</span>
                </th>
                <td className="w-[38%] min-w-[10rem] py-2 pr-4">
                  <div className="relative h-5" role="img" aria-label={`${pts(c.diff)}, 95% range ${ptsRange(c.range)}`} title={`${pts(c.diff)} (95% range ${ptsRange(c.range)}, p = ${c.p.toFixed(3)})`}>
                    <div className="absolute inset-y-0 w-px bg-muted" style={{ left: at(0) }} />
                    <div className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-full bg-ink" style={{ left: at(c.range[0]), right: `calc(100% - ${at(c.range[1])})` }} />
                    <div className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink ring-2 ring-paper" style={{ left: at(c.diff) }} />
                  </div>
                </td>
                <td className="whitespace-nowrap py-2 text-right font-mono">{pts(c.diff)}<span className="block text-xs text-muted">{ptsRange(c.range)}</span></td>
                <td className="py-2 pl-3">{verdict(c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Right of the line: the first-named system scored higher. A range that crosses zero is a result: these questions cannot show a difference, though there may be one.</p>
    </div>
  );
}

export function Caveat({ shows, doesNotShow }: { shows: string; doesNotShow: string }) {
  return (
    <dl className="grid max-w-prose gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      <dt className="font-medium">What this shows</dt><dd className="text-muted">{shows}</dd>
      <dt className="font-medium">What it does not</dt><dd className="text-muted">{doesNotShow}</dd>
    </dl>
  );
}

const PIPELINE: Record<Harness['rows'][number]['pipeline'], string> = {
  fixed: 'fixed pipeline', agent_one_tool: 'agent loop, one tool', agent_many_tools: 'agent loop, several tools', agent_code: 'agent loop, writes code',
};

/** pending: the site file's `provisional` field is set for this section, so empty cells wait on the final report shape. */
export function HarnessSection({ harness, pending = false }: { harness: Harness; pending?: boolean }) {
  const name = (id: string) => harness.rows.find((r) => r.id === id)?.label ?? id;
  return (
    <>
      <ScoresTable
        caption={`Harnesses compared on ${harness.nQuestions} questions`}
        rows={harness.rows.map((r) => ({ id: r.id, label: r.label, detail: `${PIPELINE[r.pipeline]} · writer: ${r.writer}`, scores: r.scores, pending }))}
      />
      <p className="text-xs text-muted">
        {harness.nQuestions} {harness.split === 'dev' ? 'questions used while building (the choice was made on these)' : 'held-out questions, not seen while building'}.
        Same questions, same scoring code for every row.
      </p>
      <MetricComparisons comparisons={harness.comparisons} nameOf={name} />
      <Caveat shows={harness.shows} doesNotShow={harness.doesNotShow} />
    </>
  );
}

export function OutsideSection({ outside, pending = false }: { outside: Outside; pending?: boolean }) {
  const name = (id: string) => (id === 'ours' ? outside.ours.label : id === 'theirs' ? outside.theirs.label : id);
  const differs = outside.metrics.filter((m) => !m.sameMethod);
  return (
    <>
      <p role="note" className="max-w-prose border-l-2 border-ink pl-3 text-sm">
        <strong>Not like for like.</strong> {outside.product} answers in its own form, at its own breadth and speed. Both ran on the
        same {outside.nQuestions} questions and were scored by the same code where the measure allows.
      </p>
      <ScoresTable
        caption={`This system and ${outside.product} on ${outside.nQuestions} questions`}
        // Only our row waits on the report shape; theirs is final as run, so its gaps stay "not measured".
        rows={[{ id: 'theirs', label: outside.theirs.label, scores: outside.theirs.scores }, { id: 'ours', label: outside.ours.label, scores: outside.ours.scores, pending }]}
      />
      {differs.length > 0 && (
        <div className="space-y-1 text-sm">
          <h3 className="font-semibold">Measured differently for the two</h3>
          <ul className="max-w-prose list-disc space-y-1 pl-5 text-muted">
            {differs.map((m) => <li key={m.name} data-metric={m.name}><span className="text-ink">{metricLabel(m.name)}:</span> {m.note}</li>)}
          </ul>
        </div>
      )}
      <MetricComparisons comparisons={outside.metrics.flatMap((m) => (m.comparison ? [m.comparison] : []))} nameOf={name} />
      <Caveat shows={outside.shows} doesNotShow={outside.doesNotShow} />
    </>
  );
}

export function JudgeCandidates({ judge }: { judge: NonNullable<EvalsSite['judge']> }) {
  if (judge.candidates.length === 0) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Which model checks: every candidate on the same planted set</h3>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-sm [font-variant-numeric:tabular-nums]">
          <caption className="sr-only">Checker candidates compared</caption>
          <thead className="text-left text-xs text-muted">
            <tr><th scope="col" className="py-1 pr-3 font-normal">Model</th><th scope="col" className="py-1 pr-3 font-normal">Faults caught</th><th scope="col" className="py-1 pr-3 font-normal">False alarms</th><th scope="col" className="py-1 pr-3 text-right font-normal">Made-up quotes</th><th scope="col" className="py-1 text-right font-normal">Cost of the set</th></tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {judge.candidates.map((c) => {
              const chosen = c.model === judge.model;
              return (
                <tr key={c.model} data-chosen={chosen || undefined} className="align-top">
                  <th scope="row" className="py-2 pr-3 text-left font-normal">
                    <span className="font-mono">{c.model}</span>
                    {chosen && <span className="ml-2 rounded border border-ink px-1.5 text-xs text-ink">chosen</span>}
                  </th>
                  <td className="py-2 pr-3"><RateCell r={c.caught} /></td>
                  <td className="py-2 pr-3"><RateCell r={c.falseAlarms} /></td>
                  <td className="py-2 pr-3 text-right font-mono">{c.invalidQuotes}</td>
                  <td className="py-2 text-right font-mono">{usd(c.costUsd)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="max-w-prose text-xs text-muted">
        Chosen by faults caught and false alarms, not by price. False alarms are counted on clean sentences that sit close to their passage, so the
        real rate on reports may be higher.
      </p>
    </div>
  );
}

export function BlindReaders({ readers }: { readers: NonNullable<EvalsSite['blindReaders']> }) {
  return (
    <p className="max-w-prose text-sm">
      Two readers (<span className="font-mono">{readers.model}</span>), blind to the system and to each other, labelled {readers.nSentences} real report
      sentences as supported by their passage or not. They agreed on <span className="font-mono">{pct(readers.agreement.rate)}</span> ({pctRange(readers.agreement.range)});
      kappa <span className="font-mono">{readers.kappa.value.toFixed(2)}</span> ({readers.kappa.range[0].toFixed(2)}–{readers.kappa.range[1].toFixed(2)}). A third reader settled the splits.{' '}
      {readers.judgeAgreement
        ? <>The chosen checker matched the settled labels on <span className="font-mono">{pct(readers.judgeAgreement.rate)}</span> ({pctRange(readers.judgeAgreement.range)}).</>
        : <>The checker against the settled labels: not measured yet.</>}{' '}
      {readers.judgeCaught && (
        <>Of the sentences the readers found unsupported, the checker flagged {readers.judgeCaught.k} of {readers.judgeCaught.n} ({pctRange(readers.judgeCaught.range)}).{' '}</>
      )}
      {readers.judgeFalseAlarms && (
        <>Of those they found supported, it wrongly flagged {readers.judgeFalseAlarms.k} of {readers.judgeFalseAlarms.n} ({pctRange(readers.judgeFalseAlarms.range)}).{' '}</>
      )}
      <span className="text-muted">These readers are models too; the planted faults above stay the only test whose answers no model wrote.</span>
    </p>
  );
}

export function ExpertReview({ review }: { review: NonNullable<EvalsSite['expertReview']> }) {
  return (
    <div className="space-y-3">
      <p className="max-w-prose text-sm">
        <span className="rounded border border-rule px-1.5 py-0.5 text-xs text-muted">One model’s review, not a score</span>{' '}
        <span className="font-mono">{review.model}</span> read {review.nReports} finished reports as a domain reviewer would and listed its objections.
        {review.sentToResearch ? ' They were passed back to improve the research step.' : ' They have not been acted on yet.'}
      </p>
      {review.objections.length === 0 ? <p className="text-sm text-muted">No objections raised.</p> : (
        <ul className="space-y-3">
          {review.objections.map((o) => (
            <li key={o.theme} className="border-l-2 border-rule pl-3 text-sm">
              <p><span className="font-medium">{o.theme}</span> <span className="text-muted">· in {o.count} of {review.nReports} reports</span></p>
              <p className="text-muted">For example: <q className="font-serif text-ink">{o.example}</q></p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export type RunFile = { file: string; about: string };

/** Where the raw (clipped) outputs of this run are, and the command that rescores them. */
export function RawOutputs({ runsUrl, rerun, files }: { runsUrl: string | null; rerun: string | null; files: RunFile[] | null }) {
  if (!runsUrl && !rerun) return null;
  return (
    <div className="space-y-3 text-sm">
      {runsUrl && (files && files.length > 0 ? (
        <ul className="divide-y divide-rule rounded border border-rule">
          {files.map((f) => (
            <li key={f.file} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2">
              <a href={`${runsUrl}${f.file}`} download className="font-mono text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-current">{f.file}</a>
              <span className="text-muted">{f.about}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-muted">Raw outputs: <a href={runsUrl} className="font-mono text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-current">{runsUrl}</a></p>)}
      {rerun && (
        <div className="space-y-1">
          <p className="text-muted">To rescore this run from its saved outputs, from the <span className="font-mono">evals</span> folder:</p>
          <pre className="overflow-x-auto rounded bg-sunk px-3 py-2 font-mono text-xs"><code>{rerun}</code></pre>
        </div>
      )}
      {runsUrl && <p className="text-xs text-muted">Long texts in these files are cut to 300 characters to keep them small; the numbers are complete.</p>}
    </div>
  );
}
