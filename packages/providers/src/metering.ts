// Cost lines, counted exactly once. runStep opens a scope around each step's run; the clients record the lines of
// every call they complete into the current scope; runStep saves them with the step in the ledger, so a replayed
// step brings its lines back and a lost one is never counted. Outside a scope (research's in-memory runs) nothing
// is recorded.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { CostLine } from '@research-service/shared';

const scopes = new AsyncLocalStorage<{ lines: CostLine[] }>();

export function recordCostLines(lines: CostLine[]): void {
  scopes.getStore()?.lines.push(...lines);
}

/** Runs `work` in a fresh scope. The scope's lines are readable whether `work` succeeds or throws. */
export function meterScope(): { lines: CostLine[]; run<T>(work: () => Promise<T>): Promise<T> } {
  const scope = { lines: [] as CostLine[] };
  return { lines: scope.lines, run: (work) => scopes.run(scope, work) };
}

/** Adds lines of the same kind and detail together, keeping a per-unit price that matches their total. */
export function mergeCostLines(lines: CostLine[]): CostLine[] {
  const merged = new Map<string, CostLine>();
  for (const line of lines) {
    const key = `${line.kind}|${line.detail ?? ''}`;
    const seen = merged.get(key);
    if (!seen) {
      merged.set(key, { ...line });
      continue;
    }
    seen.units += line.units;
    seen.usd += line.usd;
    seen.unitPriceUsd = seen.units > 0 ? seen.usd / seen.units : line.unitPriceUsd;
  }
  return [...merged.values()].map((l) => ({ ...l, usd: Math.round(l.usd * 1e9) / 1e9 }));
}
