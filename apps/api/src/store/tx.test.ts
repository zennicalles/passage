// The one extra attempt in transaction(): only for a transaction closed while its body was reading, never after the
// body returned (the commit may have succeeded). A fake database plays the SDK's part; no emulator needed.
import type { Firestore, Transaction } from '@google-cloud/firestore';
import { describe, expect, it } from 'vitest';
import type { Logger } from '../log.ts';
import { isClosedTransaction, transaction } from './tx.ts';

const closed = () => Object.assign(new Error('3 INVALID_ARGUMENT: Transaction is invalid or closed.'), { code: 3 });

/**
 * Each runTransaction call plays one scripted run: 'closed-in-body' makes the body's read throw the closed error,
 * 'closed-at-commit' lets the body return and then fails the commit, 'ok' commits.
 */
function fakeDb(script: ('closed-in-body' | 'closed-at-commit' | 'ok')[]) {
  const runs: string[] = [];
  let bodies = 0;
  const db = {
    async runTransaction<T>(body: (tx: Transaction) => Promise<T>): Promise<T> {
      const step = script[runs.length] ?? 'ok';
      runs.push(step);
      const tx = {
        get: async () => {
          if (step === 'closed-in-body') throw closed();
          return { data: () => undefined };
        },
      } as unknown as Transaction;
      const value = await body(tx); // an error thrown by the body rejects runTransaction, as the SDK does for it
      if (step === 'closed-at-commit') throw closed();
      return value;
    },
  } as unknown as Firestore;
  const body = async (tx: Transaction) => {
    bodies += 1;
    await tx.get({} as never);
    return 'committed';
  };
  return { db, body, runs, bodies: () => bodies };
}

function logs() {
  const lines: { message: string; fields: Record<string, unknown> }[] = [];
  const log: Logger = (_s, message, fields = {}) => void lines.push({ message, fields });
  return { lines, log };
}

describe('transaction(): one more attempt for a transaction closed during its body', () => {
  it('runs it once more and logs a warning naming the transaction', async () => {
    const { db, body, runs } = fakeDb(['closed-in-body', 'ok']);
    const { lines, log } = logs();
    await expect(transaction(db, 'task-1', body, { name: 'create task', log })).resolves.toBe('committed');
    expect(runs).toEqual(['closed-in-body', 'ok']);
    expect(lines).toEqual([{ message: expect.stringMatching(/once more/), fields: { transaction: 'create task', taskId: 'task-1' } }]);
  });

  it('does not retry when the error comes after the body returned: the commit may have been stored', async () => {
    const { db, body, runs, bodies } = fakeDb(['closed-at-commit', 'ok']);
    const { lines, log } = logs();
    const error = await transaction(db, 'task-1', body, { name: 'finish', log }).catch((e: unknown) => e);
    expect(isClosedTransaction(error)).toBe(true);
    expect(runs).toEqual(['closed-at-commit']);
    expect(bodies()).toBe(1);
    expect(lines).toEqual([]);
  });

  it('tries once more only, not in a loop, and surfaces the original error', async () => {
    const { db, body, runs } = fakeDb(['closed-in-body', 'closed-in-body', 'ok']);
    const { lines, log } = logs();
    const error = await transaction(db, 'task-1', body, { log }).catch((e: unknown) => e);
    expect(isClosedTransaction(error)).toBe(true);
    expect(runs).toEqual(['closed-in-body', 'closed-in-body']);
    expect(lines).toHaveLength(1);
  });

  it('leaves any other error from the body alone', async () => {
    const db = { runTransaction: async (b: (tx: Transaction) => Promise<unknown>) => b({} as Transaction) } as unknown as Firestore;
    let calls = 0;
    const boom = new Error('not ours to retry');
    await expect(transaction(db, 'task-1', async () => { calls += 1; throw boom; })).rejects.toBe(boom);
    expect(calls).toBe(1);
  });
});
