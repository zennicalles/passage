'use client';

// The task page's live part: polls until the task is final, then shows the report with its evidence panel,
// or the failure. On a wide screen the first citation's passage is open from the start, so the point of the
// product is visible without a click. The research trail is there throughout.
import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TaskView } from '@/lib/contract';
import { indexPassages } from '@/lib/evidence';
import { describeRange } from '@/lib/date-range';
import { duration } from '@/lib/example-state';
import { citedKinds, citedSourceCount, evidenceRows, listPassageIds, plainMathInLinks, shortDate, sourceNumbers, splitSources, trialNamesByNct } from '@/lib/evidence-table';
import { formatUsd } from '@/lib/labels';
import { citedSentenceRange, markCited } from '@/lib/sentence';
import { usePolledTask } from '@/lib/use-polled-task';
import { CodeChecks, codeCheckSummary } from './CodeChecks';
import { Fold } from './Fold';
import { EvidencePanel } from './EvidencePanel';
import { EvidenceTable, type OpenTarget } from './EvidenceTable';
import { FailedPanel } from './FailedPanel';
import { ProgressSteps } from './ProgressSteps';
import { citationCounts, Report } from './Report';
import { ReportSkeleton } from './ReportSkeleton';
import { CostLines } from './CostLines';
import { NamedStudies } from './NamedStudies';
import { NotFoundList, ResearchTrail, SearchFunnel } from './ResearchTrail';
import { StatusBadge } from './StatusBadge';

const PASSAGE_ID = /^P\d+$/;
const PASSAGE_HASH = /^#(P\d+)$/;
const FIRST_CITATION = /\[(P\d+)\]\(/;
const WIDE = '(min-width: 1024px)';

function citationLinks(passageId?: string): HTMLAnchorElement[] {
  const selector = passageId ? `.report a.citation[data-passage="${passageId}"]` : '.report a.citation';
  return [...document.querySelectorAll<HTMLAnchorElement>(selector)];
}

/** A link to a folded part opens it; the browser then scrolls to it as for any in-page link. */
function openFold(id: string) {
  return () => {
    const fold = document.getElementById(id);
    if (fold instanceof HTMLDetailsElement) fold.open = true;
  };
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

/** True on a wide screen. Assumed wide when rendering on the server, where the phone layout hides the panel by CSS. */
function useWide(): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const query = matchMedia(WIDE);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
}

/** The open passage; when opened from the evidence table, also the source and all its cited passages. */
interface Open { id: string; byReader: boolean; sourceId?: string; passages?: string[] }

export function TaskLive({ initial }: { initial: TaskView }) {
  const { task, connection } = usePolledTask(initial);
  const wide = useWide();
  const firstCited = task.report?.markdown.match(FIRST_CITATION)?.[1];
  // Before the reader does anything, the first citation is open (wide screens only; see the classes below).
  const [open, setOpen] = useState<Open | undefined>(firstCited ? { id: firstCited, byReader: false } : undefined);
  const openedFrom = useRef<HTMLElement | null>(null);
  const index = useMemo(() => indexPassages(task.sources ?? []), [task.sources]);
  const trialNames = useMemo(() => trialNamesByNct(task.sources ?? []), [task.sources]);
  const running = task.status === 'queued' || task.status === 'running';

  // When a running task completes on screen, open its first citation too.
  useEffect(() => {
    if (firstCited) setOpen((current) => current ?? { id: firstCited, byReader: false });
  }, [firstCited]);

  const openPassage = useCallback((id: string) => {
    openedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen({ id, byReader: true });
    history.replaceState(null, '', `#${id}`);
  }, []);

  const openSource = useCallback((row: OpenTarget) => {
    openedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = row.passageIds[0]!;
    setOpen({ id: first, byReader: true, sourceId: row.source.id, passages: row.passageIds });
    history.replaceState(null, '', `#${first}`);
  }, []);

  const close = useCallback(() => {
    setOpen(undefined);
    history.replaceState(null, '', location.pathname + location.search);
    openedFrom.current?.focus();
  }, []);

  // A shared link like /t/abc#P12 opens that passage, and so does changing the hash on the page.
  useEffect(() => {
    if (task.status !== 'completed') return;
    const fromHash = () => {
      const match = location.hash.match(PASSAGE_HASH);
      if (match) setOpen({ id: match[1]!, byReader: true });
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [task.status]);

  // Marks show only while their passage is in view: on a phone the first citation is open but its sheet is not,
  // so nothing is marked there until the reader taps a citation.
  const shown = open && (wide || open.byReader) ? open : undefined;

  // Mark the sentence the open citation backs: the one the reader clicked, else its first use.
  useEffect(() => {
    const open = shown;
    if (!open) return;
    if (open.passages) return markCited(open.passages.flatMap((id) => citationLinks(id)).map(citedSentenceRange));
    const from = openedFrom.current;
    const link = from instanceof HTMLAnchorElement && from.dataset.passage === open.id ? from : citationLinks(open.id)[0];
    return link ? markCited([citedSentenceRange(link)]) : undefined;
  }, [shown]);

  // Keys: j / k move between citations, Enter opens one (a native link click), Esc closes, / starts a new question.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if (event.key === 'Escape' && open?.byReader) { event.preventDefault(); close(); return; }
      if (event.key === 'j' || event.key === 'k') {
        const links = citationLinks();
        if (links.length === 0) return;
        const focused = links.indexOf(document.activeElement as HTMLAnchorElement);
        const at = focused !== -1 ? focused : links.indexOf(openedFrom.current as HTMLAnchorElement);
        const next = event.key === 'j' ? Math.min(links.length - 1, at + 1) : Math.max(0, at === -1 ? 0 : at - 1);
        links[next]?.focus();
        event.preventDefault();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  const jumpToNextCitation = useCallback(() => {
    if (!open) return;
    const links = citationLinks(open.id);
    const at = links.indexOf(openedFrom.current as HTMLAnchorElement);
    const next = links[(at + 1) % links.length];
    next?.scrollIntoView({ block: 'center' });
    next?.focus();
    openedFrom.current = next ?? null;
    setOpen({ ...open }); // re-mark the sentence at the new place
  }, [open]);

  // A citation names its passage (P105); its source's number comes from the report's own numbered Sources list.
  // Both, and how often a passage is cited, are read from the report's text while rendering, not from the page's links
  // after it loads: counted after load, the first HTML said "Cited 0 times" until the page had hydrated.
  const reportParts = useMemo(() => splitSources(task.report?.markdown ?? ''), [task.report?.markdown]);
  const numbers = useMemo(() => sourceNumbers(reportParts.sources), [reportParts]);
  const counts = useMemo(() => citationCounts(reportParts.body), [reportParts]);
  const sourceOf = useCallback((id: string) => {
    const n = numbers.byPassage.get(id);
    return n ? `source ${n} of ${numbers.total}` : undefined;
  }, [numbers]);

  const panel = open && (
    <EvidencePanel
      passageId={open.id}
      hit={index.get(open.id)}
      citedCount={counts.get(open.id) ?? 0}
      asOf={new Date(task.finishedAt ?? task.createdAt)}
      trialNames={trialNames}
      takeFocus={open.byReader && wide}
      onClose={close}
      onJumpToNextCitation={jumpToNextCitation}
      sourceLabel={sourceOf(open.id)}
    />
  );
  const sourceCount = task.sources?.length ?? 0;
  const rows = useMemo(() => (task.status === 'completed' ? evidenceRows(task) : []), [task]);
  const cited = citedSourceCount(rows);
  const took = duration(task); // the same words as the home page's cards: "15 s", "3 min"
  const parts = reportParts;
  // The new report shape opens with its headline finding in bold: that line leads, so the question steps back.
  const headlineFirst = task.status === 'completed' && /^\s*\*\*/.test(parts.body);
  const trials = rows.filter((r) => r.source.card.kind === 'trial').length;
  const noMatch = task.progress.searches.filter((s) => s.status === 'empty').length;
  const couldNot = task.progress.searches.filter((s) => s.status === 'failed' || s.status === 'skipped_budget').length;
  const misses = [noMatch > 0 && `${noMatch} found nothing`, couldNot > 0 && `${couldNot} could not run`].filter(Boolean).join(', ');
  const checks = task.report ? codeCheckSummary(task.report) : { text: '', ok: true };

  return (
    <article className="space-y-8">
      {shown && (shown.passages ?? [shown.id]).every((id) => PASSAGE_ID.test(id)) && (
        // The open citations stand out wherever they appear in the report.
        <style>{`${(shown.passages ?? [shown.id]).map((id) => `.report a.citation[data-passage="${id}"]`).join(',')}{background:var(--ink);border-color:var(--ink);color:var(--on-ink)}`}</style>
      )}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted">
          <StatusBadge status={task.status} outcome={task.outcome} />
          {task.status === 'completed' && took && <span>{took}</span>}
          {describeRange(task.options.dateRange) && <span data-date-range>{describeRange(task.options.dateRange)}</span>}
          {task.report?.asOf?.newestEvidence && <span data-newest-evidence>Newest evidence {shortDate(task.report.asOf.newestEvidence)}</span>}
          <span>{running ? 'Cost so far' : 'Cost'} <span className="font-mono text-ink">{formatUsd(task.costUsd)}</span> of a {formatUsd(task.limits.capUsd)} cap</span>
          {connection === 'retrying' && <span role="status" className="text-warn">Can’t reach the server, retrying…</span>}
          {connection === 'gone' && <span role="status" className="text-ink"><span aria-hidden className="alert-dot" />This task no longer exists.</span>}
        </div>
        <h1 className={`title max-w-[38ch] ${headlineFirst ? 'text-[1.25rem] leading-snug text-muted sm:text-[1.375rem]' : 'text-headline'}`}>{task.question}</h1>
        {task.status === 'completed' && rows.length > 0 && (
          <p data-rests-on className="max-w-[60rem] text-[0.9375rem] leading-relaxed text-muted">
            Rests on {cited} source{cited === 1 ? '' : 's'}: {citedKinds(rows).join(', ')}.{' '}
            <a href="#sources" onClick={openFold('sources')} className="link">See them all</a>
            <span className="hidden lg:inline"> · Each mark opens its passage on the right.</span>
            <span className="lg:hidden"> · Tap a mark to read its passage.</span>
          </p>
        )}
        {task.status === 'completed' && numbers.example && (
          <p data-citation-key className="max-w-[60rem] text-[0.8125rem] leading-relaxed text-muted">
            Each mark names the passage a sentence rests on, so one source can have several:{' '}
            <span className="font-mono text-ink">{listPassageIds(numbers.example.ids)}</span> are all source {numbers.example.n}.
          </p>
        )}
      </header>

      {running && (
        <div className="grid gap-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <ProgressSteps task={task} />
          <ReportSkeleton />
        </div>
      )}
      {task.status === 'failed' && <FailedPanel task={task} />}

      {task.status === 'completed' && task.report && task.outcome === 'no_evidence' && (
        // Nothing found is a result, not a failure. Code wrote the report; there are no sources, so no table and no panel.
        <div data-nothing-found className="max-w-[44rem] space-y-8">
          <Report markdown={plainMathInLinks(task.report.markdown)} onCitation={openPassage} />
          <NotFoundList task={task} />
          <CostLines task={task} />
        </div>
      )}

      {task.status === 'completed' && task.report && task.outcome !== 'no_evidence' && (
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_26rem] lg:gap-12">
          <div className="min-w-0 space-y-8">
            {task.report.note && (
              <div role="note" aria-label="Stopped early" className="card p-4 text-sm">
                <p className="font-semibold"><span aria-hidden className="alert-dot" />This report stopped early and is incomplete.</p>
                <p>{task.report.note}</p>
              </div>
            )}
            {task.simulated && task.options.simulateFailure === 'worker_crash' && (
              <div role="note" aria-label="Recovered from a crash" className="card p-4 text-sm">
                <p className="font-semibold">This run was a test: its worker was stopped once on purpose, mid-task.</p>
                <p className="text-muted">
                  A new worker picked it up and reused the steps already saved. The one call lost in the crash may or may not have
                  been charged, so the cost counts it at its most.
                </p>
              </div>
            )}
            <Report markdown={parts.body} onCitation={openPassage} sourceOf={sourceOf} />
            {/* Below the report, quieter and folded; each line carries its result. */}
            <div className="border-b border-rule pt-4">
              {rows.length > 0 && (
                <Fold id="sources" title="Sources" result={`${cited} cited, of ${sourceCount} read${trials ? ` · ${trials} trial${trials === 1 ? '' : 's'}` : ''}`}>
                  <div className="space-y-4">
                    <EvidenceTable bare task={task} openSourceId={open?.sourceId} onOpen={openSource} />
                    {parts.sources && (
                      <details className="group text-sm">
                        <summary className="cursor-pointer list-none text-muted">
                          <span className="inline-block text-faint transition-transform group-open:rotate-90">›</span>{' '}
                          <span className="underline decoration-rule-strong underline-offset-[3px]">The numbered list, as written at the end of the report</span>
                        </summary>
                        <div className="mt-3"><Report markdown={plainMathInLinks(parts.sources)} /></div>
                      </details>
                    )}
                  </div>
                </Fold>
              )}
              <Fold id="checks" title="Checked by code" result={checks.ok ? `✓ ${checks.text}` : checks.text} alert={!checks.ok} defaultOpen={!checks.ok}>
                <CodeChecks bare report={task.report} onPassage={openPassage} trialNames={trialNames} />
              </Fold>
              {misses && (
                <Fold id="no-match" title="Searches that found nothing" result={misses}>
                  <NotFoundList bare task={task} />
                </Fold>
              )}
              {(task.cost.lines?.length ?? 0) > 0 && (
                <Fold id="cost" title="What it cost" result={<><span className="font-mono text-ink">{formatUsd(task.costUsd)}</span> of a {formatUsd(task.limits.capUsd)} cap</>}>
                  <CostLines bare task={task} />
                </Fold>
              )}
              {task.progress.searches.length > 0 && (
                <Fold id="research" title="How this was researched" result={<SearchFunnel task={task} citedSources={cited} />}>
                  <div className="space-y-4">
                    <NamedStudies task={task} onPassage={openPassage} />
                    <ResearchTrail task={task} onPassage={openPassage} />
                  </div>
                </Fold>
              )}
            </div>
          </div>
          <div className="hidden lg:block">
            <div className="sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto">
              {wide && panel ? panel : (
                <p className="rounded-lg border border-dashed border-rule-strong p-4 text-sm text-muted">The passage behind a citation opens here.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* On a phone the passage opens as a sheet from the bottom, only when the reader asks for it. */}
      <Dialog.Root open={!wide && !!open?.byReader} onOpenChange={(isOpen) => { if (!isOpen) close(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/20" />
          {/* No trigger opens this sheet, so on close focus goes back to the citation that opened it, not to the page top. */}
          <Dialog.Content aria-describedby={undefined} onCloseAutoFocus={(event) => { event.preventDefault(); openedFrom.current?.focus(); }} className="fixed inset-x-0 bottom-0 z-50 max-h-[80vh] overflow-y-auto rounded-t-2xl bg-panel p-1 shadow-[var(--shadow-lift)]">
            <Dialog.Title className="sr-only">Evidence {open?.id}</Dialog.Title>
            {panel}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {task.progress.searches.length > 0 && !(task.status === 'completed' && task.report && task.outcome !== 'no_evidence') && (
        <section aria-labelledby="how-researched" className="space-y-3 border-t border-rule pt-5">
          <h2 id="how-researched" className="label">How this was researched</h2>
          <SearchFunnel task={task} citedSources={task.status === 'completed' ? cited : undefined} />
          {task.status === 'completed' && <NamedStudies task={task} onPassage={openPassage} />}
          <details open={running} className="group">
            <summary className="cursor-pointer list-none text-sm text-ink">
              <span className="inline-block text-faint transition-transform group-open:rotate-90">›</span>{' '}
              <span className="underline decoration-rule-strong underline-offset-[3px]">Every search, by sub-question ({task.progress.searches.length})</span>
            </summary>
            <div className="mt-4"><ResearchTrail task={task} onPassage={task.status === 'completed' ? openPassage : undefined} /></div>
          </details>
        </section>
      )}
    </article>
  );
}
