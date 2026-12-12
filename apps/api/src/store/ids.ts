import { createHash, randomUUID } from 'node:crypto';
import type { TaskOptions } from '@research-service/shared';

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

/**
 * The task id is derived from who asked and their Idempotency-Key, so a repeated POST lands on the same document and
 * Firestore's create() turns the race between two copies into one winner. 20 base32 characters = 100 bits.
 */
export function taskIdFor(clientId: string, idempotencyKey: string | undefined): string {
  const key = idempotencyKey ?? randomUUID();
  return base32(createHash('sha256').update(`${clientId}:${key}`).digest()).slice(0, 20);
}

/** Options with keys sorted and lists in a fixed order, so the same request always prints the same way. */
export function canonicalOptions(options: TaskOptions | undefined): string {
  const o = options ?? {};
  const canonical = {
    dateRange: o.dateRange ? { from: o.dateRange.from ?? null, to: o.dateRange.to ?? null } : null,
    sourceFamilies: o.sourceFamilies ? [...new Set(o.sourceFamilies)].sort() : null,
    simulateFailure: o.simulateFailure ?? null,
  };
  return JSON.stringify(canonical);
}

/** Same key with a different question or options is a client bug: answered 409, never silently merged. */
export function requestFingerprint(question: string, options: TaskOptions | undefined): string {
  return createHash('sha256').update(`${question}\n${canonicalOptions(options)}`).digest('hex');
}

/** The UTC day a task is charged to: budgets/{YYYY-MM-DD}. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Seconds until the next UTC midnight, when a new day's budget opens. */
export function secondsUntilNextDay(ms: number): number {
  const next = new Date(ms);
  next.setUTCHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil((next.getTime() - ms) / 1000));
}

/** The queue's task name: one queue message per task, so a double enqueue is refused by Cloud Tasks itself. */
export function queueTaskName(taskId: string): string {
  return createHash('sha256').update(taskId).digest('hex');
}
