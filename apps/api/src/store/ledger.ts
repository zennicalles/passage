// The step ledger in Firestore: runStep's memory, so a restarted task replays finished steps instead of paying
// for them again. Each move is one transaction over the task document (budget, lease) and the step document, and
// each one checks the lease generation first, so a worker that lost the task cannot write to it.
import { Timestamp, type DocumentReference, type Firestore, type Transaction } from '@google-cloud/firestore';
import { metered, overChargeOf, release, reserve, settle, wrapUpReached, type BudgetState, type LedgerStep, type StepLedger } from '@research-service/providers';
import { isFinal, type StepDoc, type TaskDoc } from './docs.ts';
import { LeaseLost } from './store.ts';
import { transaction } from './tx.ts';
import { withTaskLock } from './task-lock.ts';

export interface FirestoreLedger extends StepLedger {
  /** The budget as of this worker's last write; enough for the pipeline's synchronous 80% check. */
  wrapUpReached(): boolean;
  lastBudget(): BudgetState | undefined;
}

/** A step charged more than it reserved: told once, after the ledger has recorded it. */
export interface OverCharge {
  step: string;
  reservationUsd: number;
  costUsd: number;
  overUsd: number;
}

export function createFirestoreLedger(
  db: Firestore,
  taskId: string,
  generation: number,
  now: () => number = Date.now,
  onOverCharge: (o: OverCharge) => void = () => {},
): FirestoreLedger {
  const taskRef = db.collection('tasks').doc(taskId) as DocumentReference<TaskDoc>;
  const stepRef = (key: string) => taskRef.collection('steps').doc(key) as DocumentReference<StepDoc>;
  let cached: BudgetState | undefined;

  async function owned(tx: Transaction): Promise<TaskDoc> {
    const task = (await tx.get(taskRef)).data();
    if (!task || isFinal(task) || task.lease.generation !== generation) throw new LeaseLost(taskId);
    return task;
  }

  async function stepIn(tx: Transaction, key: string): Promise<StepDoc> {
    const step = (await tx.get(stepRef(key))).data();
    if (!step) throw new Error(`ledger has no step ${key}`);
    return step;
  }

  /** One ledger move: read the task and step, compute, write both. */
  async function move(key: string, change: (task: TaskDoc, step: StepDoc) => { budget: BudgetState; step: Partial<StepDoc>; costByKind?: TaskDoc['costByKind'] }) {
    await withTaskLock(taskId, () => transaction(db, taskId, async (tx) => {
      const task = await owned(tx);
      const step = await stepIn(tx, key);
      const next = change(task, step);
      tx.update(stepRef(key), { ...next.step, updatedAt: Timestamp.fromMillis(now()) });
      tx.update(taskRef, { budget: next.budget, version: task.version + 1, ...(next.costByKind ? { costByKind: next.costByKind } : {}) });
      cached = next.budget;
    }, { name: 'ledger move' }));
  }

  return {
    wrapUpReached: () => (cached ? wrapUpReached(cached) : false),
    lastBudget: () => cached,

    async read(key) {
      const step = (await stepRef(key).get()).data();
      if (!step) return undefined;
      const { valueJson, updatedAt: _updatedAt, ...rest } = step;
      return { ...rest, ...(valueJson !== undefined ? { value: JSON.parse(valueJson) as unknown } : {}) } as LedgerStep;
    },

    async abandon(key) {
      await move(key, (task, step) => {
        if (step.status !== 'pending') return { budget: task.budget, step: {} };
        return { budget: release(task.budget, step.reservedUsd, true), step: { reservedUsd: 0 } };
      });
    },

    async begin({ key, kind, owner, reserveUsd, optional, fromWriterReserve, countsTowardStepLimit }) {
      return withTaskLock(taskId, () => transaction(db, taskId, async (tx) => {
        const task = await owned(tx);
        const previous = (await tx.get(stepRef(key))).data();
        const result = reserve(task.budget, { reserveUsd, optional, fromWriterReserve, paid: kind !== 'code', countsTowardStepLimit });
        cached = task.budget;
        if (!result.ok) return { started: false as const, reason: result.reason };
        // A new attempt starts a fresh record but keeps the earlier attempts' receipts: every charge stays traceable.
        const step: StepDoc = {
          key,
          kind,
          status: 'pending',
          owner,
          attempt: (previous?.attempt ?? 0) + 1,
          reservedUsd: reserveUsd,
          reservationUsd: reserveUsd,
          ...(previous?.receipts ? { receipts: previous.receipts } : {}),
          updatedAt: Timestamp.fromMillis(now()),
        };
        tx.set(stepRef(key), step);
        tx.update(taskRef, { budget: result.state, version: task.version + 1 });
        cached = result.state;
        return { started: true as const };
      }, { name: 'ledger begin' }));
    },

    async finish(key, _owner, value, costUsd, meter) {
      let over: OverCharge | undefined;
      await move(key, (task, step) => {
        const costByKind = { ...task.costByKind };
        if (step.kind === 'valyu') costByKind.valyuUsd += costUsd;
        if (step.kind === 'model') costByKind.modelUsd += costUsd;
        over = overChargeIn(key, step.reservedUsd, costUsd);
        return {
          budget: settle(task.budget, step.reservedUsd, costUsd),
          step: { status: 'done', reservedUsd: 0, costUsd, ...(over ? { overChargeUsd: over.overUsd } : {}), ...(value !== undefined ? { valueJson: JSON.stringify(value) } : {}), ...metered(step, meter) },
          costByKind,
        };
      });
      if (over) onOverCharge(over);
    },

    async attemptFailed(key, _owner, possiblyCharged, meter) {
      await move(key, (task, step) => ({
        budget: release(task.budget, step.reservedUsd, possiblyCharged),
        step: { reservedUsd: 0, ...metered(step, meter && { lines: [], receipts: meter.receipts }) },
      }));
    },

    async fail(key, _owner, failure, meter) {
      let over: OverCharge | undefined;
      await move(key, (task, step) => {
        over = undefined;
        // A failed call with a known charge is settled at that cost, like a finished one.
        if (failure.costUsd === undefined) {
          return { budget: release(task.budget, step.reservedUsd, failure.possiblyCharged), step: { status: 'failed', reservedUsd: 0, failure, ...metered(step, meter) } };
        }
        const costByKind = { ...task.costByKind };
        if (step.kind === 'valyu') costByKind.valyuUsd += failure.costUsd;
        if (step.kind === 'model') costByKind.modelUsd += failure.costUsd;
        over = overChargeIn(key, step.reservedUsd, failure.costUsd);
        const marked = over ? { overChargeUsd: over.overUsd } : {};
        return { budget: settle(task.budget, step.reservedUsd, failure.costUsd), step: { status: 'failed', reservedUsd: 0, failure, ...marked, ...metered(step, meter) }, costByKind };
      });
      if (over) onOverCharge(over);
    },

    async budget() {
      const task = (await taskRef.get()).data();
      if (!task) throw new LeaseLost(taskId);
      cached = task.budget;
      return task.budget;
    },
  };
}

function overChargeIn(step: string, reservationUsd: number, costUsd: number): OverCharge | undefined {
  const overUsd = overChargeOf(reservationUsd, costUsd);
  return overUsd > 0 ? { step, reservationUsd, costUsd, overUsd } : undefined;
}
