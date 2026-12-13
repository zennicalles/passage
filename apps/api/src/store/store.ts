// Every change to a task is one Firestore transaction. The rules, in the order a task meets them:
//   create   One transaction: the task document (with an Idempotency-Key its id comes from the key, so a repeat lands
//            on it; without one the id is random), plus the task's whole cap reserved against the day. The day admits
//            tasks; the task admits calls. A task with no key whose enqueue failed is failed at once (failUnqueued).
//   claim    A worker takes the lease: generation + 1. Final → nothing to do. Live lease elsewhere → come back later.
//            Past the 30-minute wall clock → failed/timeout.
//   write    Every later write checks the generation first; a worker that lost its lease gets LeaseLost and stops.
//   finish   One transaction: result doc + final status + lease released + the day settled.
//   repair   A task left unfinished past its wall clock is failed as timeout, its reservation back to the day, when it
//            is read or listed, a create needs room or a worker claims it, and otherwise by the scheduled sweep
//            (sweepStaleTasks, the worker's POST /sweep, every five minutes).
import { FieldPath, Timestamp, type DocumentReference, type Firestore, type Transaction } from '@google-cloud/firestore';
import { mergeCostLines, type BudgetState } from '@research-service/providers';
import { FAILURE_MESSAGES, SIMULATED_PREFIX, type CompletedReason, type CostLine, type FailedReason, type Progress, type TaskError, type TaskOptions, type TaskSummary, type TaskView } from '@research-service/shared';
import { isFinal, toSummary, toView, type DayDoc, type InternalCause, type ResultDoc, type StepDoc, type TaskDoc } from './docs.ts';
import { dayOf, requestFingerprint, secondsUntilNextDay, taskIdFor } from './ids.ts';
import { withTaskLock } from './task-lock.ts';
import type { Logger } from '../log.ts';
import { transaction } from './tx.ts';

export class LeaseLost extends Error {
  override readonly name = 'LeaseLost';
  readonly taskId: string;
  constructor(taskId: string) {
    super(`lease on task ${taskId} is held by another worker`);
    this.taskId = taskId;
  }
}

export interface StoreConfig {
  taskCapUsd: number;
  dailyCapUsd: number;
  maxRunningPerClient: number;
  leaseMs: number;
  /** Wall-clock bound from creation: 30 minutes. */
  hardDeadlineMs: number;
  maxSteps: number;
  maxRuntimeMs: number;
  /** Set aside at creation so research cannot spend the report's money. */
  writerReserveUsd: number;
  writerSteps: number;
  /** (480 + 20) s of worker time at Cloud Run's rate: an estimate. */
  computeReserveUsd: number;
  now?: () => number;
  /** Where a stale task's repair is reported. Default: nowhere (tests). */
  log?: Logger;
  /** Stale tasks repaired per query, by a create that needs room or by the sweep. Default 50. */
  sweepBatch?: number;
}

/**
 * Where a stale task was found: the read of its own page, a list, a create that needed room, a worker's claim, or
 * the scheduled sweep.
 */
type RepairVia = 'read' | 'list' | 'create' | 'claim' | 'sweep';

/** Cloud Run's published price for 1 vCPU and 512 MiB, per second of instance time. Compute cost is this × time: an estimate. */
export const COMPUTE_USD_PER_SECOND = 0.00002525;

/** progress.message once a task is done, by outcome. */
const DONE_MESSAGE: Record<CompletedReason, string> = {
  complete: 'Report ready',
  complete_partial: 'Report ready (stopped early)',
  no_evidence: 'Nothing found',
};

export const DEFAULT_STORE_CONFIG: Omit<StoreConfig, 'writerReserveUsd'> = {
  taskCapUsd: 0.4,
  dailyCapUsd: 5,
  maxRunningPerClient: 2,
  leaseMs: 120_000,
  hardDeadlineMs: 30 * 60_000,
  maxSteps: 30,
  maxRuntimeMs: 480_000,
  writerSteps: 2,
  // 8 minutes of worker time plus start-up, at the compute price.
  computeReserveUsd: 500 * COMPUTE_USD_PER_SECOND,
};


/**
 * The task's cost line by line: every step's lines from the ledger, compute (estimated), and calls whose outcome is
 * unknown (counted at their worst case). They add up to spentUsd + possiblyChargedUsd.
 */
export function finalCostLines(stepLines: CostLine[], budget: BudgetState, computeUsdTotal: number): CostLine[] {
  const lines = mergeCostLines(stepLines);
  if (computeUsdTotal > 0) {
    lines.push({ kind: 'compute_seconds', units: Math.round((computeUsdTotal / COMPUTE_USD_PER_SECOND) * 10) / 10, unitPriceUsd: COMPUTE_USD_PER_SECOND, usd: computeUsdTotal, estimated: true });
  }
  if (budget.possiblyChargedUsd > 0) {
    lines.push({ kind: 'possibly_charged', units: 1, unitPriceUsd: budget.possiblyChargedUsd, usd: budget.possiblyChargedUsd, estimated: true });
  }
  return lines;
}


/** A result over this fails clearly instead of hitting Firestore's 1 MiB document limit. */
export const MAX_RESULT_BYTES = 900_000;

export type CreateOutcome =
  | { kind: 'created'; task: TaskSummary }
  | { kind: 'existing'; task: TaskSummary }
  | { kind: 'idempotency_conflict' }
  | { kind: 'daily_cap_reached'; retryAfterSeconds: number }
  | { kind: 'too_many_running' };

export type ClaimOutcome =
  | { kind: 'missing' }
  | { kind: 'final' }
  | { kind: 'expired' }
  | { kind: 'held'; retryAfterSeconds: number }
  | { kind: 'claimed'; generation: number; task: TaskDoc };

export interface Finish {
  outcome: CompletedReason;
  result: ResultDoc;
  computeUsd: number;
  activeMsDelta: number;
}

export interface Fail {
  reason: FailedReason;
  step?: string;
  cause?: InternalCause;
  /** A code-written sentence from the pipeline, added after the reason's fixed message. */
  detail?: string;
  computeUsd: number;
  activeMsDelta: number;
}

export function taskError(reason: FailedReason, simulated: boolean, step?: string, provider?: 'valyu' | 'model', detail?: string): TaskError {
  const fixed = FAILURE_MESSAGES[reason];
  const message = detail ? `${fixed.message} ${detail}` : fixed.message;
  const retryable = fixed.retryable;
  return {
    reason,
    message: simulated ? `${SIMULATED_PREFIX}${message}` : message,
    retryable,
    ...(step ? { step } : {}),
    ...(provider ? { provider } : {}),
  };
}

export function createStore(db: Firestore, config: StoreConfig) {
  const now = config.now ?? Date.now;
  const tasks = db.collection('tasks');
  const budgets = db.collection('budgets');
  const taskRef = (id: string) => tasks.doc(id) as DocumentReference<TaskDoc>;
  const dayRef = (day: string) => budgets.doc(day) as DocumentReference<DayDoc>;
  const resultRef = (id: string) => taskRef(id).collection('result').doc('final') as DocumentReference<ResultDoc>;

  async function readDay(tx: Transaction, day: string): Promise<DayDoc> {
    const snap = await tx.get(dayRef(day));
    return snap.data() ?? { reservedUsd: 0, spentUsd: 0, tasks: 0 };
  }

  /** Release the task's cap from its day and add what it really cost, possibly-charged calls included. */
  function settleDay(tx: Transaction, task: TaskDoc, day: DayDoc, budget: BudgetState) {
    tx.set(dayRef(task.day), {
      reservedUsd: Math.max(0, day.reservedUsd - task.budget.capUsd),
      spentUsd: day.spentUsd + budget.spentUsd + budget.possiblyChargedUsd,
      tasks: day.tasks,
    });
  }

  /** Compute's measured estimate replaces its reserve; anything still reserved can no longer be spent. */
  function closeBudget(budget: BudgetState, computeUsd: number): BudgetState {
    return {
      ...budget,
      spentUsd: budget.spentUsd + computeUsd,
      possiblyChargedUsd: budget.possiblyChargedUsd + budget.reservedUsd,
      reservedUsd: 0,
      writerReserveLeftUsd: 0,
      computeReserveUsd: 0,
    };
  }

  /** Every cost line the task's steps recorded. Read inside the final transaction, before any write. */
  async function readStepLines(tx: Transaction, taskId: string): Promise<CostLine[]> {
    const steps = await tx.get(taskRef(taskId).collection('steps'));
    return steps.docs.flatMap((d) => (d.data() as StepDoc).lines ?? []);
  }

  /** Writes the task as failed and settles its day. Call inside a transaction, after every read. */
  function writeFailed(tx: Transaction, task: TaskDoc, day: DayDoc, fail: Fail, stepLines: CostLine[]) {
    const nowTs = Timestamp.fromMillis(now());
    const budget = closeBudget(task.budget, fail.computeUsd);
    const computeUsd = task.costByKind.computeUsd + fail.computeUsd;
    const update: Partial<TaskDoc> = {
      status: 'failed',
      outcome: fail.reason,
      error: taskError(fail.reason, task.simulated === true, fail.step, fail.cause && 'provider' in fail.cause ? fail.cause.provider : undefined, fail.detail),
      finishedAt: nowTs,
      version: task.version + 1,
      budget,
      costByKind: { ...task.costByKind, computeUsd },
      costLines: finalCostLines(stepLines, budget, computeUsd),
      lease: { generation: task.lease.generation, expiresAt: null },
      activeMs: task.activeMs + fail.activeMsDelta,
      progress: { ...task.progress, stage: 'done', message: 'Stopped' },
      ...(fail.cause ? { internalError: { ...fail.cause, ...(fail.step ? { step: fail.step } : {}) } } : {}),
    };
    tx.update(taskRef(task.id), update);
    settleDay(tx, task, day, budget);
  }

  /** Reads the task and checks this worker still holds it. */
  async function readOwned(tx: Transaction, taskId: string, generation: number): Promise<TaskDoc> {
    const task = (await tx.get(taskRef(taskId))).data();
    if (!task || isFinal(task) || task.lease.generation !== generation) throw new LeaseLost(taskId);
    return task;
  }

  /**
   * A task past its 30-minute wall clock that never finished (the queue gave up, or it was saved but never queued)
   * is failed as timeout, and its day reservation goes back. Each repair is logged once, after it is stored, with
   * ids and figures only: never the question.
   */
  function reportRepair(task: TaskDoc, via: RepairVia): void {
    config.log?.('WARNING', 'repaired stale task', {
      taskId: task.id,
      was: task.status,
      minutesPastDeadline: Math.round((now() - task.hardDeadlineAt.toMillis()) / 60_000),
      via,
    });
  }

  async function repairIfStale(taskId: string, via: RepairVia): Promise<boolean> {
    let repaired: TaskDoc | undefined;
    await transaction(db, taskId, async (tx) => {
      repaired = undefined;
      const task = (await tx.get(taskRef(taskId))).data();
      if (!task || isFinal(task) || now() < task.hardDeadlineAt.toMillis()) return;
      const day = await readDay(tx, task.day);
      const lines = await readStepLines(tx, taskId);
      writeFailed(tx, task, day, { reason: 'timeout', computeUsd: 0, activeMsDelta: 0 }, lines);
      repaired = task;
    }, { name: 'repair stale task' });
    if (repaired) reportRepair(repaired, via);
    return repaired !== undefined;
  }

  const isStale = (task: TaskDoc) => !isFinal(task) && now() >= task.hardDeadlineAt.toMillis();

  /** Lists repair what they show: a stale task is failed first, then shown as it now is. */
  async function freshen(docs: TaskDoc[]): Promise<TaskDoc[]> {
    const stale = docs.filter(isStale);
    if (stale.length === 0) return docs;
    await Promise.all(stale.map((t) => repairIfStale(t.id, 'list')));
    const again = await db.getAll(...stale.map((t) => taskRef(t.id)));
    const byId = new Map(again.flatMap((s) => (s.exists ? [[s.id, s.data() as TaskDoc] as const] : [])));
    return docs.map((t) => byId.get(t.id) ?? t);
  }

  const sweepBatch = config.sweepBatch ?? 50;

  /**
   * Tasks past their wall clock that nobody has read since: failed now, so their caps go back to the day. One batch;
   * returns how many were found stale and how many this call repaired (another reader may have repaired one first).
   */
  async function repairStaleTasks(via: RepairVia = 'create'): Promise<{ found: number; repaired: number }> {
    const stale = await tasks
      .where('status', 'in', ['queued', 'running'])
      .where('hardDeadlineAt', '<=', Timestamp.fromMillis(now()))
      .limit(sweepBatch)
      .get();
    const done = await Promise.all(stale.docs.map((d) => repairIfStale(d.id, via)));
    return { found: stale.size, repaired: done.filter(Boolean).length };
  }

  /** The scheduled sweep: batches until one comes back short, so a backlog of any size is cleared in one call. */
  async function sweepStaleTasks(): Promise<number> {
    let repaired = 0;
    for (;;) {
      const batch = await repairStaleTasks('sweep');
      repaired += batch.repaired;
      if (batch.found < sweepBatch) return repaired;
    }
  }

  async function tryCreate(input: { clientId: string; idempotencyKey?: string; question: string; options?: TaskOptions }): Promise<CreateOutcome> {
    const id = taskIdFor(input.clientId, input.idempotencyKey);
    const fingerprint = requestFingerprint(input.question, input.options);
    return transaction(db, id, async (tx) => {
      const existing = (await tx.get(taskRef(id))).data();
      if (existing) return existing.fingerprint === fingerprint ? { kind: 'existing', task: toSummary(existing) } : { kind: 'idempotency_conflict' };

      const running = await tx.get(tasks.where('clientId', '==', input.clientId).where('status', 'in', ['queued', 'running']).limit(config.maxRunningPerClient));
      if (running.size >= config.maxRunningPerClient) return { kind: 'too_many_running' };

      const nowMs = now();
      const day = dayOf(nowMs);
      const dayDoc = await readDay(tx, day);
      if (dayDoc.reservedUsd + dayDoc.spentUsd + config.taskCapUsd > config.dailyCapUsd + 1e-9) {
        return { kind: 'daily_cap_reached', retryAfterSeconds: secondsUntilNextDay(nowMs) };
      }

      const options = input.options ?? {};
      const task: TaskDoc = {
        id,
        clientId: input.clientId,
        fingerprint,
        question: input.question,
        options,
        ...(options.simulateFailure ? { simulated: true as const } : {}),
        status: 'queued',
        createdAt: Timestamp.fromMillis(nowMs),
        hardDeadlineAt: Timestamp.fromMillis(nowMs + config.hardDeadlineMs),
        day,
        version: 1,
        progress: { stage: 'queued', message: 'Waiting to start', stepsDone: 0, searches: [] },
        budget: {
          capUsd: config.taskCapUsd,
          spentUsd: 0,
          possiblyChargedUsd: 0,
          reservedUsd: 0,
          writerReserveLeftUsd: config.writerReserveUsd,
          computeReserveUsd: config.computeReserveUsd,
          paidSteps: 0,
          maxSteps: config.maxSteps,
          writerStepsLeft: config.writerSteps,
        },
        costByKind: { valyuUsd: 0, modelUsd: 0, computeUsd: 0 },
        lease: { generation: 0, expiresAt: null },
        activeMs: 0,
        limits: { capUsd: config.taskCapUsd, maxSteps: config.maxSteps, maxRuntimeMs: config.maxRuntimeMs },
      };
      tx.create(taskRef(id), task);
      tx.set(dayRef(day), { reservedUsd: dayDoc.reservedUsd + config.taskCapUsd, spentUsd: dayDoc.spentUsd, tasks: dayDoc.tasks + 1 });
      return { kind: 'created', task: toSummary(task) };
    }, { name: 'create task' });
  }

  return {
    taskRef,

    /** POST /tasks. When the day looks full, stale tasks are repaired first, then the request is tried once more. */
    async createTask(input: { clientId: string; idempotencyKey?: string; question: string; options?: TaskOptions }): Promise<CreateOutcome> {
      const first = await tryCreate(input);
      if (first.kind !== 'daily_cap_reached' && first.kind !== 'too_many_running') return first;
      if ((await repairStaleTasks()).found === 0) return first;
      return tryCreate(input);
    },

    /** GET /tasks/:id, repairing a task left past its wall clock. */
    async getTask(taskId: string): Promise<TaskView | undefined> {
      let task = (await taskRef(taskId).get()).data();
      if (!task) return undefined;
      if (!isFinal(task) && now() >= task.hardDeadlineAt.toMillis()) {
        await repairIfStale(taskId, 'read');
        task = (await taskRef(taskId).get()).data()!;
      }
      const result = task.status === 'completed' ? (await resultRef(taskId).get()).data() : undefined;
      return toView(task, result, now());
    },

    async getTasksByIds(ids: string[]): Promise<TaskSummary[]> {
      // getAll() with no references throws: no ids is simply no tasks.
      if (ids.length === 0) return [];
      const snaps = await db.getAll(...ids.map(taskRef));
      const docs = await freshen(snaps.flatMap((s) => (s.exists ? [s.data() as TaskDoc] : [])));
      return docs.map(toSummary);
    },

    /** This client's tasks, newest first. The cursor is opaque to callers. */
    async listTasks(clientId: string, limit: number, cursor?: string): Promise<{ tasks: TaskSummary[]; nextCursor?: string }> {
      let query = tasks.where('clientId', '==', clientId).orderBy('createdAt', 'desc').orderBy(FieldPath.documentId(), 'desc');
      if (cursor) {
        const [millis, id] = Buffer.from(cursor, 'base64url').toString('utf8').split(':');
        query = query.startAfter(Timestamp.fromMillis(Number(millis)), id);
      }
      const page = await query.limit(limit + 1).get();
      const docs = page.docs.slice(0, limit).map((d) => d.data() as TaskDoc);
      const last = docs.at(-1);
      return {
        tasks: (await freshen(docs)).map(toSummary),
        ...(page.size > limit && last ? { nextCursor: Buffer.from(`${last.createdAt.toMillis()}:${last.id}`).toString('base64url') } : {}),
      };
    },

    /**
     * A create with no Idempotency-Key whose enqueue failed: the task is failed at once, so its reservation goes back
     * to the day and a resend makes a fresh task. False if a worker already has it (the enqueue got through after all).
     */
    async failUnqueued(taskId: string): Promise<boolean> {
      let failed = false;
      await transaction(db, taskId, async (tx) => {
        failed = false;
        const task = (await tx.get(taskRef(taskId))).data();
        if (!task || task.status !== 'queued') return;
        const day = await readDay(tx, task.day);
        const lines = await readStepLines(tx, taskId);
        writeFailed(tx, task, day, { reason: 'internal', detail: 'It could not be queued, so it never started and nothing was spent.', computeUsd: 0, activeMsDelta: 0 }, lines);
        failed = true;
      }, { name: 'fail unqueued' });
      return failed;
    },

    /** The worker's first move on POST /run. */
    async claim(taskId: string): Promise<ClaimOutcome> {
      let expired: TaskDoc | undefined;
      const outcome = await transaction<ClaimOutcome>(db, taskId, async (tx) => {
        expired = undefined;
        const task = (await tx.get(taskRef(taskId))).data();
        if (!task) return { kind: 'missing' };
        if (isFinal(task)) return { kind: 'final' };
        const nowMs = now();
        if (nowMs >= task.hardDeadlineAt.toMillis()) {
          const day = await readDay(tx, task.day);
          const lines = await readStepLines(tx, taskId);
          writeFailed(tx, task, day, { reason: 'timeout', computeUsd: 0, activeMsDelta: 0 }, lines);
          expired = task;
          return { kind: 'expired' };
        }
        if (task.lease.expiresAt && task.lease.expiresAt.toMillis() > nowMs) return { kind: 'held', retryAfterSeconds: 30 };
        const generation = task.lease.generation + 1;
        const update = {
          status: 'running' as const,
          lease: { generation, expiresAt: Timestamp.fromMillis(nowMs + config.leaseMs) },
          startedAt: task.startedAt ?? Timestamp.fromMillis(nowMs),
          version: task.version + 1,
        };
        tx.update(taskRef(taskId), update);
        return { kind: 'claimed', generation, task: { ...task, ...update } };
      }, { name: 'claim' });
      if (expired) reportRepair(expired, 'claim');
      return outcome;
    },

    /** Every 30 s while working: extend the lease and record the time used. Throws LeaseLost if taken over. */
    async heartbeat(taskId: string, generation: number, activeMsDelta: number): Promise<{ activeMs: number }> {
      return withTaskLock(taskId, () => transaction(db, taskId, async (tx) => {
        const task = await readOwned(tx, taskId, generation);
        // A released lease stays released: a late heartbeat must not take it back from the next delivery.
        if (task.lease.expiresAt === null) throw new LeaseLost(taskId);
        const activeMs = task.activeMs + activeMsDelta;
        tx.update(taskRef(taskId), { 'lease.expiresAt': Timestamp.fromMillis(now() + config.leaseMs), activeMs });
        return { activeMs };
      }, { name: 'heartbeat' }));
    },

    /** On SIGTERM: give the lease up at once so the queue's retry can claim it without waiting it out. */
    async release(taskId: string, generation: number, activeMsDelta: number): Promise<void> {
      await withTaskLock(taskId, () => transaction(db, taskId, async (tx) => {
        const task = (await tx.get(taskRef(taskId))).data();
        if (!task || isFinal(task) || task.lease.generation !== generation) return;
        tx.update(taskRef(taskId), { 'lease.expiresAt': null, activeMs: task.activeMs + activeMsDelta });
      }, { name: 'release lease' }));
    },

    async updateProgress(taskId: string, generation: number, change: (p: Progress) => Progress): Promise<void> {
      await withTaskLock(taskId, () => transaction(db, taskId, async (tx) => {
        const task = await readOwned(tx, taskId, generation);
        tx.update(taskRef(taskId), { progress: change(task.progress), version: task.version + 1 });
      }, { name: 'update progress' }));
    },

    /** The final commit: result + completed + lease released + day settled, all or nothing. */
    async finish(taskId: string, generation: number, finish: Finish): Promise<void> {
      const bytes = Buffer.byteLength(JSON.stringify(finish.result));
      if (bytes > MAX_RESULT_BYTES) throw new Error(`result is ${bytes} bytes, over the ${MAX_RESULT_BYTES} limit`);
      await withTaskLock(taskId, () => transaction(db, taskId, async (tx) => {
        const task = await readOwned(tx, taskId, generation);
        const day = await readDay(tx, task.day);
        const lines = await readStepLines(tx, taskId);
        const budget = closeBudget(task.budget, finish.computeUsd);
        const computeUsd = task.costByKind.computeUsd + finish.computeUsd;
        tx.set(resultRef(taskId), finish.result);
        tx.update(taskRef(taskId), {
          status: 'completed',
          outcome: finish.outcome,
          finishedAt: Timestamp.fromMillis(now()),
          version: task.version + 1,
          budget,
          costByKind: { ...task.costByKind, computeUsd },
          costLines: finalCostLines(lines, budget, computeUsd),
          lease: { generation, expiresAt: null },
          activeMs: task.activeMs + finish.activeMsDelta,
          progress: { ...task.progress, stage: 'done', message: DONE_MESSAGE[finish.outcome] },
        });
        settleDay(tx, task, day, budget);
      }, { name: 'finish' }));
    },

    async fail(taskId: string, generation: number, fail: Fail): Promise<void> {
      await withTaskLock(taskId, () => transaction(db, taskId, async (tx) => {
        const task = await readOwned(tx, taskId, generation);
        const day = await readDay(tx, task.day);
        const lines = await readStepLines(tx, taskId);
        writeFailed(tx, task, day, fail, lines);
      }, { name: 'fail' }));
    },

    async readTaskDoc(taskId: string): Promise<TaskDoc | undefined> {
      return (await taskRef(taskId).get()).data();
    },

    async readDay(day: string): Promise<DayDoc | undefined> {
      return (await dayRef(day).get()).data();
    },

    repairStaleTasks,
    sweepStaleTasks,
  };
}

export type Store = ReturnType<typeof createStore>;
