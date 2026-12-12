'use client';

// "What this report rests on": one row per source the report cites, before the prose, so a reader sees the kind,
// size and state of the evidence at a glance. Every cell comes from the source's parsed record; there is no
// grade or quality column, because we do not assess risk of bias.
import { useState } from 'react';
import type { TaskView } from '@/lib/contract';
import { tierLabel } from '@/lib/evidence';
import { citedSourceCount, evidenceRows, type EvidenceRow } from '@/lib/evidence-table';
import { KindIcon } from './KindIcon';
import { ResultsNote } from './ResultsNote';

const COLLAPSED = 8;

/** What a click opens: a source and the passages of it (and of anything under it) that the report cites. */
export type OpenTarget = Pick<EvidenceRow, 'source' | 'passageIds'>;

function Dash() {
  return <span className="text-faint">—</span>;
}

export function EvidenceTable({ task, openSourceId, onOpen, bare = false }: {
  task: TaskView;
  bare?: boolean;
  openSourceId?: string;
  onOpen: (target: OpenTarget) => void;
}) {
  const rows = evidenceRows(task);
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, COLLAPSED);
  const trials = rows.filter((r) => r.source.card.kind === 'trial').length;
  const anyNone = rows.some((r) => r.results?.kind === 'none');
  // Sentences that name a trial but cite neither its record nor a paper linked to it.
  const flagsByNct = new Map<string, number>();
  for (const f of task.report?.trialFlags ?? []) flagsByNct.set(f.nctId, (flagsByNct.get(f.nctId) ?? 0) + 1);

  return (
    <section aria-labelledby="evidence-table" className="space-y-2">
      <div className={bare ? 'sr-only' : 'flex items-baseline justify-between gap-4'}>
        <h2 id="evidence-table" className="label">What this report rests on</h2>
        <p className="text-xs text-faint">{citedSourceCount(rows)} sources cited{trials ? ` · ${trials} trial${trials === 1 ? '' : 's'}` : ''}</p>
      </div>
      <div className="overflow-x-auto rounded-lg border border-rule">
        <table className="w-full min-w-[40rem] border-collapse text-[0.8125rem] leading-snug [font-variant-numeric:tabular-nums]">
          <thead className="border-b border-rule bg-sunk text-left text-[0.6875rem] uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="px-3 py-2 font-semibold">Source</th>
              <th scope="col" className="px-3 py-2 font-semibold">Kind</th>
              <th scope="col" className="px-3 py-2 font-semibold">Phase · size</th>
              <th scope="col" className="px-3 py-2 font-semibold">Status</th>
              <th scope="col" className="px-3 py-2 font-semibold">Date</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Cited</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {shown.map((row) => {
              const open = row.source.id === openSourceId;
              const kind = row.source.card.kind;
              return (
                <tr
                  key={row.source.id}
                  data-source={row.source.id}
                  aria-current={open || undefined}
                  onClick={() => onOpen(row)}
                  className={`cursor-pointer align-top transition-colors hover:bg-sunk ${open ? 'bg-accent-soft hover:bg-accent-soft' : ''}`}
                >
                  <th scope="row" className="max-w-[18rem] px-3 py-2.5 text-left font-normal">
                    {/* The row's button: keyboard users reach every row; the whole row is also a click target. */}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); onOpen(row); }}
                      className="line-clamp-2 text-left font-medium text-ink hover:text-accent"
                      title={row.source.title}
                    >
                      {row.name}
                    </button>
                    {row.detail && <span className="mt-0.5 block truncate font-mono text-[0.6875rem] text-muted">{row.detail}</span>}
                    {row.source.card.kind === 'trial' && flagsByNct.get(row.source.card.nctId) ? (
                      <span data-trial-flag className="mt-1 block text-xs text-warn">
                        <span aria-hidden className="alert-dot" />Named in {flagsByNct.get(row.source.card.nctId)} sentence{flagsByNct.get(row.source.card.nctId) === 1 ? '' : 's'} that
                        cite neither its record nor a paper linked to it (see Checked by code)
                      </span>
                    ) : null}
                    {row.reportedIn.length > 0 && (
                      <ul aria-label={`Reported in, for ${row.name}`} className="mt-1.5 space-y-1 border-l border-rule pl-2">
                        {row.reportedIn.map((r) => (
                          <li key={r.source.id} data-source={r.source.id} aria-current={r.source.id === openSourceId || undefined}
                            className={`text-xs ${r.source.id === openSourceId ? 'text-accent' : 'text-muted'}`}>
                            <span className="sr-only">Reported in: </span>
                            <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r); }}
                              className="line-clamp-1 text-left text-ink hover:text-accent" title={r.source.title}>
                              {r.name}
                            </button>
                            <span className="font-mono text-[0.6875rem]">
                              {[r.detail, tierLabel(r.source, true).toLowerCase(), `${r.citedIn}×`].filter(Boolean).join(' · ')}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </th>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted">
                    <span className="inline-flex items-center gap-1.5"><KindIcon kind={kind} />{tierLabel(row.source, true)}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    {row.phase || row.size ? (
                      <>
                        {row.phase && <span className="block">{row.phase}</span>}
                        {row.size && <span className="block font-mono text-xs text-muted">{row.size} enrolled</span>}
                      </>
                    ) : <Dash />}
                  </td>
                  <td className="px-3 py-2.5">
                    {row.status ? (
                      <>
                        <span className="block">{row.status}</span>
                        <span className="block text-xs"><ResultsNote results={row.results} /></span>
                      </>
                    ) : kind === 'preprint' ? <span className="text-warn">Not peer reviewed</span>
                      : kind === 'paper' ? <span className="text-muted">Published</span>
                      : <Dash />}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted">{row.date ?? <Dash />}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right text-muted">
                    {row.citedIn} <span className="sr-only">sentence{row.citedIn === 1 ? '' : 's'}</span><span aria-hidden>×</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-faint">
        <p>
          From each source’s own record: registry fields for trials, publication data for papers. “Cited” counts
          the report’s sentences that cite the source. A paper or page that states a trial’s registration number is
          listed under that trial, which then counts its sentences too.
          {anyNone && ' "None posted" means Valyu’s copy of the registry has no results date; check ClinicalTrials.gov, which may be newer.'}
        </p>
        {rows.length > COLLAPSED && (
          <button type="button" onClick={() => setAll(!all)} className="text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-current">
            {all ? 'Show fewer' : `Show all ${rows.length}`}
          </button>
        )}
      </div>
    </section>
  );
}
