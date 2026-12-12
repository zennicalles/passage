'use client';

// The task page's live part: polls until the task is final, then shows the report with its evidence panel,
// or the failure. On a wide screen the first citation's passage is open from the start, so the point of the
// product is visible without a click. The research trail is there throughout.
import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TaskView } from '@/lib/contract';
import { indexPassages } from '@/lib/evidence';
import { describeRange } from '@/lib/date-range';
import { citedSourceCount, evidenceRows, shortDate } from '@/lib/evidence-table';
import { formatUsd } from '@/lib/labels';
import { citedSentenceRange, markCited } from '@/lib/sentence';
import { usePolledTask } from '@/lib/use-polled-task';
import { CodeChecks } from './CodeChecks';
import { EvidencePanel } from './EvidencePanel';
import { EvidenceTable, type OpenTarget } from './EvidenceTable';
import { FailedPanel } from './FailedPanel';
import { ProgressSteps } from './ProgressSteps';
import { Report } from './Report';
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

  // Mark the sentence the open citation backs: the one the reader clicked, else its first use.
  useEffect(() => {
    if (!open) return;
    if (open.passages) return markCited(open.passages.flatMap((id) => citationLinks(id)).map(citedSentenceRange));
    const from = openedFrom.current;
    const link = from instanceof HTMLAnchorElement && from.dataset.passage === open.id ? from : citationLinks(open.id)[0];
    return link ? markCited([citedSentenceRange(link)]) : undefined;
  }, [open]);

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

  const [citedCount, setCitedCount] = useState(0);
  useEffect(() => { setCitedCount(open ? citationLinks(open.id).length : 0); }, [open]);

  const panel = open && (
    <EvidencePanel
      passageId={open.id}
      hit={index.get(open.id)}
      citedCount={citedCount}
      asOf={new Date(task.finishedAt ?? task.createdAt)}
      takeFocus={open.byReader && wide}
      onClose={close}
      onJumpToNextCitation={jumpToNextCitation}
    />
  );
  const sourceCount = task.sources?.length ?? 0;
  const rows = useMemo(() => (task.status === 'completed' ? evidenceRows(task) : []), [task]);
  const cited = citedSourceCount(rows);
  const minutes = task.startedAt && task.finishedAt
    ? Math.max(1, Math.round((Date.parse(task.finishedAt) - Date.parse(task.startedAt)) / 60_000))
    : undefined;

  return (
    <article className="space-y-8">
      {open && (open.passages ?? [open.id]).every((id) => PASSAGE_ID.test(id)) && (
        // The open citations stand out wherever they appear in the report.
        <style>{`${(open.passages ?? [open.id]).map((id) => `.report a.citation[data-passage="${id}"]`).join(',')}{background:var(--accent);border-color:var(--accent);color:var(--paper)}`}</style>
      )}
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted">
          <StatusBadge status={task.status} outcome={task.outcome} />
          {task.status === 'completed' && minutes !== undefined && <span>{minutes} min</span>}
          {task.status === 'completed' && rows.length > 0 && <span>{cited} of {sourceCount} sources cited</span>}
          {describeRange(task.options.dateRange) && <span data-date-range>{describeRange(task.options.dateRange)}</span>}
          {task.report?.asOf?.newestEvidence && <span data-newest-evidence>Newest evidence {shortDate(task.report.asOf.newestEvidence)}</span>}
          <span>{running ? 'Cost so far' : 'Cost'} <span className="font-mono text-ink">{formatUsd(task.costUsd)}</span> of a {formatUsd(task.limits.capUsd)} cap</span>
          {connection === 'retrying' && <span role="status" className="text-warn">Can’t reach the server, retrying…</span>}
          {connection === 'gone' && <span role="status" className="text-fail">This task no longer exists.</span>}
        </div>
        <h1 className="max-w-[40ch] text-[1.75rem] font-semibold leading-tight tracking-tight">{task.question}</h1>
      </header>

      {running && (
        <div className="grid gap-8 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <ProgressSteps task={task} />
          <ReportSkeleton />
        </div>
      )}
      {task.status === 'failed' && <FailedPanel task={task} />}

      {task.status === 'completed' && task.report && task.outcome === 'no_evidence' && (
        // Item 22: nothing found is a result. Code wrote the report; there are no sources, so no table and no panel.
        <div data-nothing-found className="max-w-[44rem] space-y-8">
          <Report markdown={task.report.markdown} onCitation={openPassage} />
          <NotFoundList task={task} />
          <CostLines task={task} />
        </div>
      )}

      {task.status === 'completed' && task.report && task.outcome !== 'no_evidence' && (
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="min-w-0 space-y-8">
            <p className="border-b border-rule pb-4 text-[0.9375rem] text-muted">
              Read from {sourceCount} source{sourceCount === 1 ? '' : 's'}; the {cited} cited are listed first. Each small numbered mark in the report opens the passage its sentence rests on.{' '}
              <span className="hidden lg:inline">The first one is open on the right.</span>
              <span className="lg:hidden">Tap one to read it.</span>
            </p>
            {task.report.note && (
              <div role="note" aria-label="Stopped early" className="rounded border border-warn/40 bg-warn-soft p-3 text-sm">
                <p className="font-semibold text-warn">This report stopped early and is incomplete.</p>
                <p>{task.report.note}</p>
              </div>
            )}
            {task.simulated && task.options.simulateFailure === 'worker_crash' && (
              <div role="note" aria-label="Recovered from a crash" className="rounded border border-rule bg-sunk p-3 text-sm">
                <p className="font-semibold">This run was a test: its worker was stopped once on purpose, mid-task.</p>
                <p className="text-muted">
                  A new worker picked it up and reused the steps already saved. The one call lost in the crash may or may not have
                  been charged, so the cost counts it at its most.
                </p>
              </div>
            )}
            <EvidenceTable task={task} openSourceId={open?.sourceId} onOpen={openSource} />
            <Report markdown={task.report.markdown} onCitation={openPassage} />
            <CodeChecks report={task.report} onPassage={openPassage} />
            <NotFoundList task={task} />
            <CostLines task={task} />
          </div>
          <div className="hidden lg:block">
            <div className="sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto">
              {wide && panel ? panel : (
                <p className="rounded border border-dashed border-rule-strong p-4 text-sm text-faint">The passage behind a citation opens here.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* On a phone the passage opens as a sheet from the bottom, only when the reader asks for it. */}
      <Dialog.Root open={!wide && !!open?.byReader} onOpenChange={(isOpen) => { if (!isOpen) close(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/20" />
          <Dialog.Content aria-describedby={undefined} className="fixed inset-x-0 bottom-0 z-50 max-h-[80vh] overflow-y-auto rounded-t-xl bg-panel p-1 shadow-lg">
            <Dialog.Title className="sr-only">Evidence {open?.id}</Dialog.Title>
            {panel}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {task.progress.searches.length > 0 && (
        <section aria-labelledby="how-researched" className="space-y-3 border-t border-rule pt-5">
          <h2 id="how-researched" className="label">How this was researched</h2>
          <SearchFunnel task={task} citedSources={task.status === 'completed' ? cited : undefined} />
          {task.status === 'completed' && <NamedStudies task={task} onPassage={openPassage} />}
          <details open={running} className="group">
            <summary className="cursor-pointer list-none text-sm text-accent">
              <span className="inline-block transition-transform group-open:rotate-90">›</span> Every search, by sub-question ({task.progress.searches.length})
            </summary>
            <div className="mt-4"><ResearchTrail task={task} onPassage={task.status === 'completed' ? openPassage : undefined} /></div>
          </details>
        </section>
      )}
    </article>
  );
}
