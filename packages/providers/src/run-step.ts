// runStep: run each pipeline step at most once per task, paying for it inside the cap.
// The whole rule, in order:
//   1. A step already done is replayed from the ledger. A step that already failed rethrows its saved failure.
//   2. A pending step left by an earlier attempt may have been charged: count it, then run it again.
//   3. Reserve the step's worst case. If it does not fit, skip the step and say why.
//   4. Run it. On success, save the value and the measured cost.
//   5. On a failure that may have cost money (timeout, 5xx, lost connection), count the attempt and try again
//      under a fresh reservation, at most twice. Any other failure is saved and rethrown.
// Anything that is not a ProviderFailure (a crash, an abort, a lost lease) leaves the step pending and rethrows.
import { ProviderFailure, type RunStep, type StepOutcome, type StepSpec } from '@research-service/shared';
import { noFaults, type Faults } from './faults.ts';
import { meterScope } from './metering.ts';
import type { StepLedger, StoredFailure } from './ledger.ts';
import { realClock, type Clock } from './pacer.ts';

/** Waits before the second and third attempt of a step whose failure may have cost money. */
export const PAID_RETRY_WAITS_MS = [1_000, 4_000];

const RETRIED_KINDS = new Set(['server', 'timeout', 'network']);

export interface RunStepConfig {
  ledger: StepLedger;
  /** This worker attempt's identity (its lease generation). */
  owner: string;
  signal: AbortSignal;
  clock?: Clock;
  faults?: Faults;
  retryWaitsMs?: number[];
}

function toStored(f: ProviderFailure): StoredFailure {
  return {
    provider: f.provider,
    kind: f.kind,
    possiblyCharged: f.possiblyCharged,
    attempts: f.attempts,
    ...(f.httpStatus !== undefined ? { httpStatus: f.httpStatus } : {}),
    ...(f.code !== undefined ? { code: f.code } : {}),
    ...(f.costUsd !== undefined ? { costUsd: f.costUsd } : {}),
  };
}

function fromStored(s: StoredFailure): ProviderFailure {
  return new ProviderFailure(s.provider, s.kind, s.possiblyCharged, s.attempts, s.httpStatus, s.code, s.costUsd);
}

/** Values are saved as JSON; the first run returns the same JSON copy a replay would, so both behave alike. */
function asJson<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

export function createRunStep(config: RunStepConfig): RunStep {
  const { ledger, owner, signal } = config;
  const clock = config.clock ?? realClock;
  const faults = config.faults ?? noFaults;
  const waits = config.retryWaitsMs ?? PAID_RETRY_WAITS_MS;

  return async function runStep<T>(spec: StepSpec<T>): Promise<StepOutcome<T>> {
    const paid = spec.kind !== 'code';
    const existing = await ledger.read(spec.key);
    if (existing?.status === 'done') return { status: 'done', value: existing.value as T, replayed: true };
    if (existing?.status === 'failed') {
      const replayed = fromStored(existing.failure!);
      replayed.step = spec.key;
      throw replayed;
    }
    if (existing?.status === 'pending') await ledger.abandon(spec.key, owner);

    let lastFailure: ProviderFailure | undefined;
    for (let retry = 0; ; retry++) {
      signal.throwIfAborted();
      const begun = await ledger.begin({
        key: spec.key,
        kind: spec.kind,
        owner,
        reserveUsd: paid ? spec.worstCaseUsd : 0,
        optional: spec.optional ?? false,
        fromWriterReserve: spec.fromWriterReserve ?? false,
        ...(spec.countsTowardStepLimit === false ? { countsTowardStepLimit: false } : {}),
      });
      if (!begun.started) {
        if (!lastFailure) return { status: 'skipped', reason: begun.reason };
        // The budget cannot cover another try: the step fails with what went wrong last.
        await ledger.fail(spec.key, owner, toStored(lastFailure));
        lastFailure.step = spec.key;
        throw lastFailure;
      }

      const meter = meterScope();
      try {
        const { value, costUsd } = await meter.run(() => spec.run(signal));
        if (paid) await faults.at('afterPaidCall', spec.key);
        const saved = asJson(value);
        await ledger.finish(spec.key, owner, saved, costUsd, meter);
        await faults.at('afterLedgerCommit', spec.key);
        return { status: 'done', value: saved, replayed: false };
      } catch (error) {
        if (!(error instanceof ProviderFailure)) throw error;
        lastFailure = error;
        if (RETRIED_KINDS.has(error.kind) && retry < waits.length) {
          await ledger.attemptFailed(spec.key, owner, error.possiblyCharged, meter);
          await clock.sleep(waits[retry]!, signal);
          continue;
        }
        // A failure that was billed anyway (a cut-off or refused answer) keeps its cost lines.
        // Receipts are kept for every failure (a possibly-charged call's request id is how to ask the provider);
        // cost lines only when the provider reported a charge.
        await ledger.fail(spec.key, owner, toStored(error), { lines: error.costUsd !== undefined ? meter.lines : [], receipts: meter.receipts });
        error.step = spec.key;
        throw error;
      }
    }
  };
}
