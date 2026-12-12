// Cost lines and provider receipts, counted exactly once. runStep opens a scope around each step's run; the clients
// record into the current scope the lines of every call they complete and a receipt for every call a provider
// answered; runStep saves both with the step in the ledger, so a replayed step brings them back and a lost one is
// never counted. Outside a scope (the in-memory runs of packages/research) nothing is recorded.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { CostLine } from '@research-service/shared';

/**
 * One provider call as the provider recorded it, so every charge can be traced to the provider's own record
 * (Valyu's transaction, Anthropic's message and request id) and argued with.
 */
export interface ProviderReceipt {
  provider: 'valyu' | 'anthropic' | 'scripted';
  /** The provider's id for the call: Valyu's tx_id, Anthropic's message id. */
  id?: string;
  /** Anthropic's request-id header, which its support asks for. Also kept on a failed call. */
  requestId?: string;
  /** What the provider reported charging: Valyu's total_deduction_dollars, Anthropic's usage at its prices. */
  costUsd?: number;
  ms: number;
  /** Tries inside the client, free retries (429, 529) included. */
  attempts: number;
  outcome: 'ok' | 'truncated' | 'refused' | 'failed';
}

/** What a step's calls left behind: cost lines and receipts. */
export interface StepMeter {
  lines: CostLine[];
  receipts: ProviderReceipt[];
}

const scopes = new AsyncLocalStorage<StepMeter>();

export function recordCostLines(lines: CostLine[]): void {
  scopes.getStore()?.lines.push(...lines);
}

export function recordReceipt(receipt: ProviderReceipt): void {
  scopes.getStore()?.receipts.push(receipt);
}

/** Runs `work` in a fresh scope. What it recorded is readable whether `work` succeeds or throws. */
export function meterScope(): StepMeter & { run<T>(work: () => Promise<T>): Promise<T> } {
  const scope: StepMeter = { lines: [], receipts: [] };
  return { lines: scope.lines, receipts: scope.receipts, run: (work) => scopes.run(scope, work) };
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
