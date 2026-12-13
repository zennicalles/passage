// One queue delivery = one call to runTask, which runs the whole task or hands it back to the queue.
//   200  the task is final (now, or already): the queue drops the message.
//   503  try again later: another worker holds the lease, the lease was lost, or this instance is shutting down.
// Every answer that is not "final" is 503, so the queue keeps the message until some worker finishes the task.
import type { Firestore } from '@google-cloud/firestore';
import {
  Crash,
  createRunStep,
  noFaults,
  realClock,
  startCheck,
  stopReasonOf,
  type Clock,
  type Faults,
} from '@research-service/providers';
import {
  PipelineStop,
  ProviderFailure,
  type FailedReason,
  type ModelClient,
  type PipelineLimits,
  type ProgressSink,
  type RunPipeline,
  type SearchRecord,
  type ValyuClient,
} from '@research-service/shared';
import { noEvidenceReport } from '@research-service/research';
import { describeBug, type Logger } from '../log.ts';
import type { InternalCause } from '../store/docs.ts';
import { createFirestoreLedger } from '../store/ledger.ts';
import { COMPUTE_USD_PER_SECOND, LeaseLost, type Store } from '../store/store.ts';

export { COMPUTE_USD_PER_SECOND };


export interface WorkerConfig {
  heartbeatMs: number;
  maxRuntimeMs: number;
  followUpArm: 'off' | 'control' | 'on';
}

export interface WorkerDeps {
  db: Firestore;
  store: Store;
  valyu: ValyuClient;
  model: ModelClient;
  runPipeline: RunPipeline;
  limits: PipelineLimits;
  config: WorkerConfig;
  clock?: Clock;
  faults?: Faults;
  /** Aborts when the instance receives SIGTERM. */
  shutdown?: AbortSignal;
  /** Extra seconds to bill to this task: the instance's start-up, on its first request. */
  startupMs?: () => number;
  /** How simulateFailure 'worker_crash' kills the process. Default: process.exit(1). Tests throw a Crash instead. */
  hardExit?: (detail: string) => void;
  /** Where a bug's cause is logged. Default: nowhere (tests). */
  log?: Logger;
}

/**
 * simulateFailure 'worker_crash': on the first attempt only, the second paid call's answer is lost with the whole
 * process, after the call was made and before the ledger recorded it. The retry must find the first step done
 * (and replay it) and count the second as possibly charged. Cloud Run runs one task per worker instance, so the
 * exit kills nothing but this task's attempt.
 */
function crashOnSecondPaidCall(faults: Faults, hardExit: (detail: string) => void): Faults {
  let paidCalls = 0;
  return {
    async at(seam, detail) {
      await faults.at(seam, detail);
      if (seam === 'afterPaidCall' && ++paidCalls === 2) hardExit(detail);
    },
  };
}

export type RunAnswer = { status: 200; outcome: string } | { status: 503; retryAfterSeconds: number; outcome: string };

/** Why this attempt stopped early. Only `runtime_cap` ends the task; the others hand it back to the queue. */
class Interrupted extends Error {
  override readonly name = 'Interrupted';
  readonly why: 'runtime_cap' | 'lease_lost' | 'shutdown';
  constructor(why: 'runtime_cap' | 'lease_lost' | 'shutdown') {
    super(`attempt interrupted: ${why}`);
    this.why = why;
  }
}

/** The planner's worst case, asked of the model client itself so nothing here assumes one provider's prices. */
export function plannerWorstUsd(model: Pick<ModelClient, 'worstCaseUsd'>, limits: PipelineLimits): number {
  return model.worstCaseUsd({ system: '', prompt: 'x'.repeat(limits.plannerMaxInputChars), maxOutputTokens: limits.plannerMaxOutputTokens });
}

/** The money set aside for the writer at task creation: one full writer call. */
export function writerReserveUsd(model: Pick<ModelClient, 'worstCaseUsd'>, limits: PipelineLimits): number {
  return model.worstCaseUsd({ system: '', prompt: 'x'.repeat(limits.writerMaxInputChars), maxOutputTokens: limits.writerMaxOutputTokens });
}

function progressSink(store: Store, taskId: string, generation: number): ProgressSink {
  return {
    stage: (stage, message) => store.updateProgress(taskId, generation, (p) => ({ ...p, stage, message })),
    plan: (items) => store.updateProgress(taskId, generation, (p) => ({ ...p, plan: items })),
    totalSteps: (total) => store.updateProgress(taskId, generation, (p) => ({ ...p, totalSteps: total })),
    questionKind: (questionKind) => store.updateProgress(taskId, generation, (p) => ({ ...p, questionKind })),
    search: (record: SearchRecord) =>
      store.updateProgress(taskId, generation, (p) => {
        const searches = p.searches.some((s) => s.id === record.id) ? p.searches.map((s) => (s.id === record.id ? record : s)) : [...p.searches, record];
        return { ...p, searches, stepsDone: searches.filter((s) => s.status !== 'pending').length };
      }),
  };
}

/**
 * What made the task fail, for the stored task and the log (never the API): a provider's failure, or, for an error
 * that is neither a provider failure nor a pipeline stop, our own bug with its name and redacted message.
 */
function causeOf(error: unknown): InternalCause | undefined {
  if (error instanceof PipelineStop) return undefined;
  if (!(error instanceof ProviderFailure)) {
    const bug = describeBug(error);
    return { kind: 'bug', name: bug.name, message: bug.message };
  }
  return {
    provider: error.provider,
    kind: error.kind,
    possiblyCharged: error.possiblyCharged,
    attempts: error.attempts,
    ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
    ...(error.code !== undefined ? { code: error.code } : {}),
  };
}

export async function runTask(deps: WorkerDeps, taskId: string): Promise<RunAnswer> {
  const { store, config } = deps;
  const clock = deps.clock ?? realClock;
  let faults = deps.faults ?? noFaults;

  const claim = await store.claim(taskId);
  if (claim.kind === 'missing') return { status: 200, outcome: 'missing' };
  if (claim.kind === 'final') return { status: 200, outcome: 'already_final' };
  if (claim.kind === 'expired') return { status: 200, outcome: 'timeout' };
  if (claim.kind === 'held') return { status: 503, retryAfterSeconds: claim.retryAfterSeconds, outcome: 'lease_held' };

  const { generation, task } = claim;
  const started = clock.now();
  let accounted = started;
  /** Worker time since the last record of it. */
  const takeActiveMs = () => {
    const at = clock.now();
    const delta = at - accounted;
    accounted = at;
    return delta;
  };
  const startupMs = deps.startupMs?.() ?? 0;
  const computeUsd = () => ((clock.now() - started + startupMs) / 1000) * COMPUTE_USD_PER_SECOND;

  /** Ends the task as failed. If the lease was lost meanwhile, the task is someone else's now: hand it back. */
  const finishFailed = async (reason: FailedReason, extra: { step?: string; cause?: InternalCause; detail?: string } = {}): Promise<RunAnswer> => {
    try {
      await store.fail(taskId, generation, { reason, ...extra, computeUsd: computeUsd(), activeMsDelta: takeActiveMs() });
      return { status: 200, outcome: reason };
    } catch (error) {
      if (error instanceof LeaseLost) return { status: 503, retryAfterSeconds: 30, outcome: 'lease_lost' };
      throw error;
    }
  };

  // A simulated failure runs through the real queue and worker but makes no paid call. A simulated crash runs the
  // task for real and kills the first attempt part-way.
  const simulate = task.options.simulateFailure;
  // 'no_sources' shows the "Nothing found" result: completed, no_evidence, written by code, no paid call.
  if (simulate === 'no_sources') {
    const result = noEvidenceReport({ question: task.question, searches: [], searchedAt: new Date(clock.now()).toISOString(), notMentioned: [], simulated: true });
    try {
      await store.finish(taskId, generation, {
        outcome: result.outcome,
        result: { report: result.report, sources: result.sources, sentences: result.sentences, headings: result.headings },
        computeUsd: computeUsd(),
        activeMsDelta: takeActiveMs(),
      });
      return { status: 200, outcome: result.outcome };
    } catch (error) {
      if (error instanceof LeaseLost) return { status: 503, retryAfterSeconds: 30, outcome: 'lease_lost' };
      throw error;
    }
  }
  if (simulate && simulate !== 'worker_crash') return finishFailed(simulate);
  if (simulate === 'worker_crash' && generation === 1) {
    faults = crashOnSecondPaidCall(faults, deps.hardExit ?? (() => process.exit(1)));
  }

  if (task.activeMs >= config.maxRuntimeMs) return finishFailed('timeout');

  // Checked on the first attempt only: a retry's reserves can only have shrunk.
  if (generation === 1 && !startCheck({ capUsd: task.budget.capUsd, plannerWorstUsd: plannerWorstUsd(deps.model, deps.limits), writerReserveUsd: task.budget.writerReserveLeftUsd, computeReserveUsd: task.budget.computeReserveUsd })) {
    return finishFailed('budget_exceeded');
  }

  const abort = new AbortController();
  const stop = (why: Interrupted['why']) => {
    if (!abort.signal.aborted) abort.abort(new Interrupted(why));
  };
  const runtimeTimer = setTimeout(() => stop('runtime_cap'), Math.max(0, config.maxRuntimeMs - task.activeMs));
  // The heartbeat in flight, if any. An attempt never returns, releases or crashes while one is still writing:
  // a heartbeat that landed after the release (or after a crash, in tests) would take the lease back.
  let beat: Promise<void> | undefined;
  const heartbeat = setInterval(() => {
    if (beat) return; // one at a time: a slow write is not stacked behind by more
    beat = (async () => {
      try {
        await faults.at('onHeartbeat', taskId);
        await store.heartbeat(taskId, generation, takeActiveMs());
      } catch (error) {
        if (error instanceof LeaseLost) stop('lease_lost');
        // A test's crash at the heartbeat kills the whole attempt.
        else if (error instanceof Crash && !abort.signal.aborted) abort.abort(error);
      }
    })().finally(() => {
      beat = undefined;
    });
  }, config.heartbeatMs);
  const stopHeartbeat = async () => {
    clearInterval(heartbeat);
    await beat;
  };
  const onShutdown = () => stop('shutdown');
  deps.shutdown?.addEventListener('abort', onShutdown, { once: true });
  if (deps.shutdown?.aborted) onShutdown();

  // A call that cost more than its worst case: a price or a token bound is wrong. Counted in full, and the task
  // spends nothing optional after it (wrapUpReached); this line is how we hear of it.
  const ledger = createFirestoreLedger(deps.db, taskId, generation, clock.now, (o) => deps.log?.('WARNING', 'step: charged above its reservation', { taskId, ...o }));
  try {
    const result = await deps.runPipeline({
      taskId,
      question: task.question,
      options: task.options,
      runStep: createRunStep({ ledger, owner: String(generation), signal: abort.signal, clock, faults }),
      // A resumed task's earlier steps are in this ledger: the pipeline reads them to tell it from a fresh one.
      stepState: async (key) => (await ledger.read(key))?.status,
      valyu: deps.valyu,
      model: deps.model,
      progress: progressSink(store, taskId, generation),
      wrapUpReached: () => ledger.wrapUpReached(),
      followUpArm: config.followUpArm,
      signal: abort.signal,
    });
    abort.signal.throwIfAborted();
    await faults.at('beforeFinalCommit', taskId);
    await store.finish(taskId, generation, {
      outcome: result.outcome,
      result: { report: result.report, sources: result.sources, sentences: result.sentences, headings: result.headings },
      computeUsd: computeUsd(),
      activeMsDelta: takeActiveMs(),
    });
    return { status: 200, outcome: result.outcome };
  } catch (error) {
    // A test's stand-in for a dead process: nothing more runs, not even the lease release.
    if (error instanceof Crash) throw error;
    if (abort.signal.reason instanceof Crash) throw abort.signal.reason;
    const why = abort.signal.aborted && abort.signal.reason instanceof Interrupted ? abort.signal.reason.why : undefined;
    if (why === 'runtime_cap') return finishFailed('timeout');
    if (why === 'shutdown') {
      await stopHeartbeat();
      await store.release(taskId, generation, takeActiveMs());
      return { status: 503, retryAfterSeconds: 10, outcome: 'shutting_down' };
    }
    if (why === 'lease_lost' || error instanceof LeaseLost) return { status: 503, retryAfterSeconds: 30, outcome: 'lease_lost' };
    const reason = stopReasonOf(error);
    const cause = causeOf(error);
    const step = error instanceof Error && 'step' in error && typeof error.step === 'string' ? error.step : undefined;
    const detail = error instanceof PipelineStop ? error.detail : undefined;
    if (cause?.kind === 'bug') {
      // Our own bug: the one failure that most needs its cause, logged here because the queue gets a normal 200.
      deps.log?.('ERROR', 'run: bug', { taskId, ...(step ? { step } : {}), ...describeBug(error) });
    }
    return finishFailed(reason, { ...(step ? { step } : {}), ...(cause ? { cause } : {}), ...(detail ? { detail } : {}) });
  } finally {
    clearTimeout(runtimeTimer);
    await stopHeartbeat();
    deps.shutdown?.removeEventListener('abort', onShutdown);
  }
}
