'use client';

// The task page's live part: polls until the task is final, then shows the report with its evidence panel,
// or the failure. The research trail is visible throughout.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TaskView } from '@/lib/contract';
import { indexPassages } from '@/lib/evidence';
import { formatUsd } from '@/lib/labels';
import { usePolledTask } from '@/lib/use-polled-task';
import { CodeChecks } from './CodeChecks';
import { EvidencePanel } from './EvidencePanel';
import { FailedPanel } from './FailedPanel';
import { ProgressSteps } from './ProgressSteps';
import { Report } from './Report';
import { NotFoundList, ResearchTrail } from './ResearchTrail';
import { StatusBadge } from './StatusBadge';

const PASSAGE_HASH = /^#(P\d+)$/;

function citationLinks(passageId?: string): HTMLAnchorElement[] {
  const selector = passageId ? `.report a.citation[data-passage="${passageId}"]` : '.report a.citation';
  return [...document.querySelectorAll<HTMLAnchorElement>(selector)];
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

export function TaskLive({ initial }: { initial: TaskView }) {
  const { task, connection } = usePolledTask(initial);
  const [openId, setOpenId] = useState<string>();
  const openedFrom = useRef<HTMLElement | null>(null);
  const index = useMemo(() => indexPassages(task.sources ?? []), [task.sources]);
  const running = task.status === 'queued' || task.status === 'running';

  const openPassage = useCallback((id: string) => {
    openedFrom.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpenId(id);
    history.replaceState(null, '', `#${id}`);
  }, []);

  const close = useCallback(() => {
    setOpenId(undefined);
    history.replaceState(null, '', location.pathname);
    openedFrom.current?.focus();
  }, []);

  // A shared link like /t/abc#P12 opens that passage, and so does changing the hash on the page.
  useEffect(() => {
    if (task.status !== 'completed') return;
    const fromHash = () => {
      const match = location.hash.match(PASSAGE_HASH);
      if (match) setOpenId(match[1]);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [task.status]);

  // Keys: j / k move between citations, Enter opens one (a native link click), Esc closes, / goes to a new question.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
      if (event.key === 'Escape' && openId) { event.preventDefault(); close(); return; }
      if (event.key === 'j' || event.key === 'k') {
        const links = citationLinks();
        if (links.length === 0) return;
        const at = links.indexOf(document.activeElement as HTMLAnchorElement);
        const next = event.key === 'j' ? Math.min(links.length - 1, at + 1) : Math.max(0, at === -1 ? 0 : at - 1);
        links[next]?.focus();
        event.preventDefault();
      }
      if (event.key === '/') { event.preventDefault(); location.href = '/#question'; }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openId, close]);

  const jumpToNextCitation = useCallback(() => {
    if (!openId) return;
    const links = citationLinks(openId);
    const at = links.indexOf(openedFrom.current as HTMLAnchorElement);
    const next = links[(at + 1) % links.length];
    next?.scrollIntoView({ block: 'center' });
    next?.focus();
    openedFrom.current = next ?? null;
  }, [openId]);

  const [citedCount, setCitedCount] = useState(0);
  useEffect(() => { setCitedCount(openId ? citationLinks(openId).length : 0); }, [openId]);

  return (
    <article className="space-y-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <StatusBadge status={task.status} />
          <span>Cost so far <span className="font-mono text-ink">{formatUsd(task.costUsd)}</span> of {formatUsd(task.limits.capUsd)} cap</span>
          {connection === 'retrying' && <span role="status" className="text-warn">Can’t reach the server, retrying…</span>}
          {connection === 'gone' && <span role="status" className="text-fail">This task no longer exists.</span>}
        </div>
        <h1 className="font-serif text-2xl leading-snug">{task.question}</h1>
      </header>

      {running && <ProgressSteps task={task} />}
      {task.status === 'failed' && <FailedPanel task={task} />}

      {task.status === 'completed' && task.report && (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_26rem]">
          <div className="space-y-6">
            {task.report.note && <p className="rounded border border-warn bg-warn-soft p-3 text-sm">{task.report.note}</p>}
            <p className="text-xs text-faint">Click a numbered citation to see the passage behind it. Keys: j / k to move, Enter to open, Esc to close.</p>
            <Report markdown={task.report.markdown} onCitation={openPassage} />
            <CodeChecks report={task.report} onPassage={openPassage} />
            <NotFoundList task={task} />
          </div>
          <div className={openId ? 'fixed inset-x-0 bottom-0 z-10 max-h-[70vh] overflow-y-auto lg:static lg:max-h-none' : 'hidden lg:block'}>
            <div className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
              {openId ? (
                <EvidencePanel passageId={openId} hit={index.get(openId)} citedCount={citedCount} onClose={close} onJumpToNextCitation={jumpToNextCitation} />
              ) : (
                <p className="rounded border border-dashed border-rule p-4 text-sm text-faint">The passage behind a citation opens here.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {task.progress.searches.length > 0 && (
        <details open={running} className="rounded border border-rule p-4">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-muted">What was searched</summary>
          <div className="mt-3"><ResearchTrail task={task} onPassage={task.status === 'completed' ? openPassage : undefined} /></div>
        </details>
      )}
    </article>
  );
}
