// Every Firestore transaction on a task goes through here, so contention is measured, not guessed. Firestore calls
// the callback once per attempt: a second call means the first attempt was aborted by contention and retried.
// The worker logs a task's figures when its attempt ends, so a live run shows the retry count per task. Only tasks
// the worker is watching are counted: the api's own transactions (create, failing a task it could not queue, repair) would otherwise add a
// record per task that nothing ever takes, and the api process would grow for as long as it runs.
import type { Firestore, Transaction } from '@google-cloud/firestore';
import { stdoutLogger, type Logger } from '../log.ts';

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

/**
 * The Firestore emulator, when a transaction it has aborted under lock contention reads again, answers
 * INVALID_ARGUMENT "Transaction is invalid or closed", which the SDK does not retry (it retries ABORTED, and
 * INVALID_ARGUMENT only for "transaction has expired", the backend's wording). Seen on the emulator only: three
 * identical concurrent creates failed this way in 13 of 600 rounds under load. Had production done the same, the
 * worst case was a duplicate submit answered 500 instead of "existing", with no effect on stored data.
 */
export function isClosedTransaction(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  return e?.code === 3 && typeof e.message === 'string' && /transaction is invalid or closed/i.test(e.message);
}

export interface TxOptions {
  /** Named in the warning when the one extra attempt is used. */
  name?: string;
  log?: Logger;
}

/**
 * runTransaction, counted (see watchTxStats), plus one extra attempt in one case only: the transaction was closed
 * while its body was still running (a read inside it threw isClosedTransaction). Then nothing was sent to commit, so
 * running the body again cannot repeat a stored effect. If the error comes after the body returned (from the commit
 * itself, which may have succeeded and been re-sent), it is not retried.
 */
export async function transaction<T>(db: Firestore, taskId: string, fn: (tx: Transaction) => Promise<T>, options: TxOptions = {}): Promise<T> {
  try {
    return await counted(db, taskId, fn).run;
  } catch (error) {
    if (!(error instanceof ClosedInBody)) throw error;
    (options.log ?? stdoutLogger)('WARNING', 'transaction: closed by the server during its reads, running it once more', {
      transaction: options.name ?? 'unnamed',
      taskId,
    });
    return counted(db, taskId, fn).run.catch((again: unknown) => {
      throw again instanceof ClosedInBody ? again.cause : again;
    });
  }
}

/** Marks a closed-transaction error thrown from inside the body, as opposed to one from the commit. */
class ClosedInBody extends Error {
  constructor(cause: unknown) {
    super('transaction closed during its body', { cause });
  }
}

function counted<T>(db: Firestore, taskId: string, fn: (tx: Transaction) => Promise<T>): { run: Promise<T> } {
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
  const run = db
    .runTransaction(async (tx) => {
      attempts += 1;
      try {
        return await fn(tx);
      } catch (error) {
        throw isClosedTransaction(error) ? new ClosedInBody(error) : error;
      }
    }, TX_OPTIONS)
    .finally(done);
  return { run };
}

/** The figures for one task since watchTxStats, and stops counting it. */
export function takeTxStats(taskId: string): TxStats | undefined {
  const s = stats.get(taskId);
  stats.delete(taskId);
  return s;
}
