// What a finished task cost, line by line, from the backend's own record. The lines add up to the total.
import type { CostLine, TaskView } from '@/lib/contract';
import { formatUsd } from '@/lib/labels';

// Valyu datasets as the backend names them in a cost line's detail.
const DATASET: Record<string, string> = {
  'valyu/valyu-pubmed': 'PubMed', 'valyu/valyu-arxiv': 'arXiv', 'valyu/valyu-biorxiv': 'bioRxiv', 'valyu/valyu-medrxiv': 'medRxiv',
  'valyu/valyu-chemrxiv': 'ChemRxiv', 'valyu/valyu-clinical-trials': 'ClinicalTrials.gov', 'valyu/valyu-patents': 'US patents',
  'valyu/valyu-patents-epo': 'European patents', 'valyu/valyu-drug-labels': 'FDA drug labels', 'valyu/valyu-chembl': 'ChEMBL',
  'valyu/valyu-pubchem': 'PubChem', web: 'the web',
};

function what(line: CostLine): { label: string; unit: string } {
  switch (line.kind) {
    case 'valyu_results': return { label: `Valyu search results${line.detail ? `, ${DATASET[line.detail] ?? line.detail.replace(/^valyu\/valyu-/, '')}` : ''}`, unit: 'results' };
    case 'model_input_tokens': return { label: 'Model, reading', unit: 'tokens' };
    case 'model_output_tokens': return { label: 'Model, writing', unit: 'tokens' };
    case 'model_thinking_tokens': return { label: 'Model, thinking', unit: 'tokens' };
    case 'compute_seconds': return { label: 'Worker time', unit: 'seconds' };
    case 'possibly_charged': return { label: 'Calls that may have been charged (outcome unknown), counted at most', unit: 'calls' };
  }
}

const plainUsd = (x: number) => `$${Number(x.toPrecision(3)).toLocaleString('en-GB', { maximumFractionDigits: 10 })}`;

/** Tokens are priced per million; everything else per unit. */
function priceOf(l: CostLine, unit: string): string {
  if (l.kind.startsWith('model_')) return `${plainUsd(l.unitPriceUsd * 1_000_000)} per million`;
  return `${plainUsd(l.unitPriceUsd)} per ${unit.replace(/s$/, '')}`;
}

export function CostLines({ task, bare = false }: { task: TaskView; bare?: boolean }) {
  // A line that cost nothing at a price of nothing (a call that may have run, to a free service) says nothing about cost.
  const lines = task.cost.lines?.filter((l) => l.usd > 0 || l.unitPriceUsd > 0);
  if (!lines || lines.length === 0) return null;
  const total = lines.reduce((sum, l) => sum + l.usd, 0);
  const anyEstimated = lines.some((l) => l.estimated);
  return (
    <Wrap bare={bare} summary={`What it cost, line by line (${formatUsd(total)})`}>
      <div className={bare ? 'overflow-x-auto text-sm' : 'mt-3 overflow-x-auto'}>
        <table className="w-full min-w-[30rem] [font-variant-numeric:tabular-nums]">
          <caption className="sr-only">Cost of this report, line by line</caption>
          <thead className="text-left text-xs text-muted">
            <tr><th scope="col" className="py-1 pr-3 font-normal">What</th><th scope="col" className="py-1 pr-3 text-right font-normal">How much</th><th scope="col" className="py-1 pr-3 text-right font-normal">At</th><th scope="col" className="py-1 text-right font-normal">Cost</th></tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {lines.map((l, i) => {
              const w = what(l);
              const per = priceOf(l, w.unit);
              return (
                <tr key={`${l.kind}-${l.detail ?? i}`} data-cost-kind={l.kind}>
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                    {w.label}{l.estimated && <span className="text-muted"> (estimated)</span>}
                    {l.detail && l.kind.startsWith('model_') && <span className="block font-mono text-xs text-muted">{l.detail}</span>}
                  </th>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-right font-mono">{l.units.toLocaleString('en-GB')} <span className="font-sans text-xs text-muted">{l.units === 1 ? w.unit.replace(/s$/, '') : w.unit}</span></td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-right font-mono text-xs text-muted">{per}</td>
                  <td className="whitespace-nowrap py-1.5 text-right font-mono">{formatUsd(l.usd)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-ink/40 font-medium">
              <th scope="row" colSpan={3} className="py-1.5 pr-3 text-left">Total</th>
              <td className="py-1.5 text-right font-mono">{formatUsd(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">
        Search is Valyu’s own charge for each result; model cost is tokens times the published price.
        {anyEstimated && ' Worker time is estimated from the seconds the worker ran and the cloud’s published rate.'}
      </p>
      {/* Absent unless a price or a bound in the code was wrong. It totals every call that cost more than it reserved:
          after the first, optional spending stops, but the writer and calls already running can still add to it. */}
      {task.cost.overChargeUsd !== undefined && task.cost.overChargeUsd > 0 && (
        <p data-over-charge className="mt-2 text-xs text-ink">
          <span aria-hidden className="alert-dot" />
          Calls cost {formatUsd(task.cost.overChargeUsd)} more than the task had set aside for them. That is included in the
          total above, and the task stopped any optional spending after the first.
        </p>
      )}
    </Wrap>
  );
}

function Wrap({ bare, summary, children }: { bare: boolean; summary: string; children: React.ReactNode }) {
  if (bare) return <>{children}</>;
  return (
    <details className="group text-sm">
      <summary className="cursor-pointer list-none text-ink">
        <span className="inline-block text-faint transition-transform group-open:rotate-90">›</span>{' '}
        <span className="underline decoration-rule-strong underline-offset-[3px] hover:decoration-current">{summary}</span>
      </summary>
      {children}
    </details>
  );
}
