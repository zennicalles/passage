// What the system searched, where, what came back and what it cost: grouped by sub-question, with the
// follow-up round shown as "named in the sources, then searched for". Empty, skipped and failed searches
// look different from each other, because "found nothing" and "could not search" mean different things.
import type { SearchRecord, SearchStatus, TaskView } from '@/lib/contract';
import { formatUsd } from '@/lib/labels';

export const SEARCH_STATUS: Record<SearchStatus, { icon: string; label: string; style: string }> = {
  pending: { icon: '…', label: 'Running', style: 'text-muted' },
  done: { icon: '✓', label: 'Found results', style: 'text-ok' },
  partial: { icon: '◐', label: 'Some sources skipped', style: 'text-warn' },
  empty: { icon: '∅', label: 'No matches', style: 'text-muted' },
  failed: { icon: '⚠', label: 'Search failed', style: 'text-fail' },
  skipped_budget: { icon: '⊘', label: 'Not run: budget', style: 'text-warn' },
};

const FAMILY_LABEL: Record<SearchRecord['family'], string> = {
  papers: 'Papers', preprints: 'Preprints', trials: 'Trials', web: 'Web',
  patents: 'Patents', drug_labels: 'Drug labels', compounds: 'Compounds',
};

function SearchRow({ search, onPassage }: { search: SearchRecord; onPassage?: (id: string) => void }) {
  const look = SEARCH_STATUS[search.status];
  const notes = [search.error, ...(search.status === 'failed' || search.status === 'partial' ? (search.warnings ?? []).map((w) => w.message) : [])].filter(Boolean);
  return (
    <li data-search-status={search.status} className="grid grid-cols-[1.25rem_1fr_auto] gap-x-2 py-1.5 text-sm">
      <span aria-hidden className={look.style}>{look.icon}</span>
      <div>
        {search.trigger && (
          <p className="text-xs text-muted">
            Follow-up: <span className="font-medium text-ink">{search.trigger.name}</span> was named in{' '}
            {search.trigger.namedIn.map((id, i) => (
              <span key={id}>{i > 0 && ', '}
                {onPassage ? <button type="button" onClick={() => onPassage(id)} className="font-mono text-accent underline">{id}</button> : <span className="font-mono">{id}</span>}
              </span>
            ))}{' '}but was not among the sources, so it was searched for by name.
          </p>
        )}
        <p><span className="text-muted">{FAMILY_LABEL[search.family]}:</span> <q className="font-serif">{search.query}</q></p>
        <p className={`text-xs ${look.style}`}>
          {look.label}{search.resultCount !== undefined && search.status !== 'empty' ? ` · ${search.resultCount} result${search.resultCount === 1 ? '' : 's'}` : ''}
          {search.dateRange && (search.dateRange.from || search.dateRange.to) ? ` · ${search.dateRange.from ?? '…'} to ${search.dateRange.to ?? 'now'}` : ''}
        </p>
        {notes.map((n) => <p key={n} className="text-xs text-muted">{n}</p>)}
      </div>
      <span className="text-right font-mono text-xs text-muted">
        {search.costUsd !== undefined ? formatUsd(search.costUsd) : ''}{search.ms !== undefined ? <><br />{(search.ms / 1000).toFixed(1)} s</> : null}
      </span>
    </li>
  );
}

/** The search funnel, PRISMA-style, from the task's own records: how much was found, kept, read and cited. */
export function SearchFunnel({ task, citedSources }: { task: TaskView; citedSources?: number }) {
  const searches = task.progress.searches.filter((s) => s.status !== 'pending');
  if (searches.length === 0) return null;
  const results = searches.reduce((sum, s) => sum + (s.resultCount ?? 0), 0);
  const sources = task.sources;
  const passages = sources?.reduce((sum, s) => sum + s.passages.length, 0);
  const steps: [number, string][] = [
    [searches.length, searches.length === 1 ? 'search' : 'searches'],
    [results, results === 1 ? 'result' : 'results'],
    ...(sources ? [[sources.length, 'sources kept'] as [number, string]] : []),
    ...(passages !== undefined ? [[passages, 'passages read'] as [number, string]] : []),
    ...(citedSources !== undefined ? [[citedSources, 'sources cited'] as [number, string]] : []),
  ];
  return (
    <p aria-label="Search funnel" className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
      {steps.map(([n, label], i) => (
        <span key={label} className="inline-flex items-baseline gap-2">
          {i > 0 && <span className="text-faint">{' '}→{' '}</span>}
          <span><span className="font-mono font-medium text-ink">{n.toLocaleString('en-GB')}</span> <span className="text-muted">{label}</span></span>
        </span>
      ))}
    </p>
  );
}

export function ResearchTrail({ task, onPassage }: { task: TaskView; onPassage?: (id: string) => void }) {
  const searches = task.progress.searches;
  const plan = task.progress.plan ?? [];
  const groups = plan.map((q) => ({ id: q.id, title: q.question, searches: searches.filter((s) => s.subQuestionId === q.id && s.round === 1) }));
  const ungrouped = searches.filter((s) => s.round === 1 && !plan.some((q) => q.id === s.subQuestionId));
  const followUps = searches.filter((s) => s.round === 2);
  const totalUsd = searches.reduce((sum, s) => sum + (s.costUsd ?? 0), 0);

  if (searches.length === 0) return <p className="text-sm text-faint">No searches yet.</p>;
  return (
    <section aria-label="Research trail" className="space-y-4">
      <p className="text-sm text-muted">
        {searches.length} searches · {formatUsd(totalUsd)} on search · {formatUsd(task.cost.byKind.modelUsd)} on the model ·{' '}
        {formatUsd(task.cost.byKind.computeUsd)} compute (estimated)
      </p>
      {[...groups, ...(ungrouped.length ? [{ id: 'other', title: 'Other searches', searches: ungrouped }] : [])]
        .filter((g) => g.searches.length > 0)
        .map((g) => (
          <div key={g.id}>
            <h3 className="font-serif text-[0.95rem]">{g.title}</h3>
            <ul className="divide-y divide-rule">{g.searches.map((s) => <SearchRow key={s.id} search={s} onPassage={onPassage} />)}</ul>
          </div>
        ))}
      {followUps.length > 0 && (
        <div>
          <h3 className="font-serif text-[0.95rem]">Round 2: following studies the sources named</h3>
          <ul className="divide-y divide-rule">{followUps.map((s) => <SearchRow key={s.id} search={s} onPassage={onPassage} />)}</ul>
        </div>
      )}
    </section>
  );
}

/** Built from the search records, not from the model's prose: what was looked for and not found, or not searched. */
/** Built from the search records, not from the model's prose: what was looked for and not found, or not searched. */
export function NotFoundList({ task, bare = false }: { task: TaskView; bare?: boolean }) {
  const none = task.progress.searches.filter((s) => s.status === 'empty');
  const couldNot = task.progress.searches.filter((s) => s.status === 'failed' || s.status === 'skipped_budget');
  if (none.length === 0 && couldNot.length === 0) return null;
  const item = (s: SearchRecord) => {
    const look = SEARCH_STATUS[s.status];
    return (
      <li key={s.id} data-search-status={s.status} className="grid grid-cols-[1.25rem_1fr] gap-x-1">
        <span aria-hidden className={look.style}>{look.icon}</span>
        <span>
          <span className="text-muted">{FAMILY_LABEL[s.family]}:</span> <q className="font-serif">{s.query}</q>
          {s.status !== 'empty' && <span className={`block text-xs ${look.style}`}>{look.label}{s.error ? `: ${s.error}` : ''}</span>}
        </span>
      </li>
    );
  };
  return (
    <section aria-label="What we looked for and didn't find" className="space-y-3">
      {!bare && <h2 className="label">What we looked for and didn’t find</h2>}
      <div className="grid gap-6 text-sm sm:grid-cols-2">
        {none.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="font-medium">Searched, no matches <span className="font-normal text-muted">({none.length})</span></h3>
            <ul className="space-y-1">{none.map(item)}</ul>
          </div>
        )}
        {couldNot.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="font-medium">Could not search <span className="font-normal text-muted">({couldNot.length})</span></h3>
            <ul className="space-y-1">{couldNot.map(item)}</ul>
          </div>
        )}
      </div>
      <p className="text-xs text-muted">No matches means the search ran and found nothing there. A search that failed or was not run is not evidence that nothing exists.</p>
    </section>
  );
}
