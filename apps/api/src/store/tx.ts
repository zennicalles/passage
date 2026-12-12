// Every Firestore transaction on a task goes through here, so contention is measured, not guessed. Firestore calls
// the callback once per attempt: a second call means the first attempt was aborted by contention and retried.
// The worker logs a task's figures when its attempt ends, so a live run shows the retry count per task. Only tasks
// the worker is watching are counted: the api's own transactions (create, cancel, repair) would otherwise add a
// record per task that nothing ever takes, and the api process would grow for as long as it runs.
import type { Firestore, Transaction } from '@google-cloud/firestore';

/** Generous on purpose: the SDK waits with growing backoff between attempts, so 30 means "never give up early". */
export const TX_OPTIONS = { maxAttempts: 30 };

export interface TxStats {
  transactions: number;
  /** Attempts beyond the first, summed over all transactions. */
  retries: number;
  /** The most attempts any one transaction needed. */
  maxAttempts: number;
  /** The slowest transaction, retries and backoff included. */
  slowestMs: number;
}

const stats = new Map<string, TxStats>();

/** Starts counting a task's transactions in this process. takeTxStats ends it. */
export function watchTxStats(taskId: string): void {
  stats.set(taskId, { transactions: 0, retries: 0, maxAttempts: 0, slowestMs: 0 });
}

export function transaction<T>(db: Firestore, taskId: string, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  const s = stats.get(taskId);
  let attempts = 0;
  const started = Date.now();
  const done = () => {
    if (!s) return;
    s.transactions += 1;
    s.retries += Math.max(0, attempts - 1);
    s.maxAttempts = Math.max(s.maxAttempts, attempts);
    s.slowestMs = Math.max(s.slowestMs, Date.now() - started);
  };
  return db
    .runTransaction((tx) => {
      attempts += 1;
      return fn(tx);
    }, TX_OPTIONS)
    .finally(done);
}

/** The figures for one task since watchTxStats, and stops counting it. */
export function takeTxStats(taskId: string): TxStats | undefined {
  const s = stats.get(taskId);
  stats.delete(taskId);
  return s;
}
