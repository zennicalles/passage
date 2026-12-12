'use client';

// "What this report rests on": one row per source the report cites, before the prose, so a reader sees the kind,
// size and state of the evidence at a glance. Every cell comes from the source's parsed record; there is no
// grade or quality column, because we do not assess risk of bias.
import { useState } from 'react';
import type { TaskView } from '@/lib/contract';
import { KIND_LABEL } from '@/lib/evidence';
import { evidenceRows, type EvidenceRow } from '@/lib/evidence-table';
import { KindIcon } from './KindIcon';
import { ResultsNote } from './ResultsNote';

const COLLAPSED = 8;

function Dash() {
  return <span className="text-faint">—</span>;
}

export function EvidenceTable({ task, openSourceId, onOpen }: {
  task: TaskView;
  openSourceId?: string;
  onOpen: (row: EvidenceRow) => void;
}) {
  const rows = evidenceRows(task);
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, COLLAPSED);
  const trials = rows.filter((r) => r.source.card.kind === 'trial').length;
  const anyNone = rows.some((r) => r.results?.kind === 'none');

  return (
    <section aria-labelledby="evidence-table" className="space-y-2">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="evidence-table" className="label">What this report rests on</h2>
        <p className="text-xs text-faint">{rows.length} sources cited{trials ? ` · ${trials} trial${trials === 1 ? '' : 's'}` : ''}</p>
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
                  </th>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted">
                    <span className="inline-flex items-center gap-1.5"><KindIcon kind={kind} />{KIND_LABEL[kind]}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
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
                        <span className="block whitespace-nowrap">{row.status}</span>
                        <span className="block whitespace-nowrap text-xs"><ResultsNote results={row.results} /></span>
                      </>
                    ) : kind === 'preprint' ? <span className="text-warn">Not peer reviewed</span>
                      : kind === 'paper' ? <span className="text-muted">Peer reviewed</span>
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
          the report’s sentences that cite the source.
          {anyNone && ' "None posted" means Valyu’s copy of the registry has no results date; check ClinicalTrials.gov, which may be newer.'}
        </p>
        {rows.length > COLLAPSED && (
          <button type="button" onClick={() => setAll(!all)} className="text-accent underline">
            {all ? 'Show fewer' : `Show all ${rows.length}`}
          </button>
        )}
      </div>
    </section>
  );
}
