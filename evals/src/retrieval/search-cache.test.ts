import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ValyuClient } from '@research-service/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createSearchCache, requestKey } from './search-cache.ts';

const dir = mkdtempSync(join(tmpdir(), 'evals-cache-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const live = (): ValyuClient & { n: number } => {
  const c = {
    n: 0,
    worstCaseUsd: () => 0.05,
    async search() { c.n++; return { txId: `tx-${c.n}`, results: [], costUsd: 0.01, warnings: [], ms: 5, attempts: 1 }; },
  };
  return c;
};
const signal = new AbortController().signal;
const opts = { maxNumResults: 5, responseLength: 500 };

describe('createSearchCache', () => {
  it('pays once, then serves the saved response with its original cost and tx id', async () => {
    const v = live();
    const cache = createSearchCache(dir, v);
    const a = await cache.search('q', opts, signal);
    const b = await cache.search('q', { ...opts, maxPrice: 50 }, signal); // maxPrice is not part of the request's identity
    expect(v.n).toBe(1);
    expect(b).toEqual(a);
    expect([cache.misses, cache.hits, cache.liveSpentUsd]).toEqual([1, 1, 0.01]);
  });
  it('replay-only mode refuses a request it has not saved, so it can never spend', async () => {
    const cache = createSearchCache(dir, null);
    await expect(cache.search('q', opts, signal)).resolves.toBeDefined();
    await expect(cache.search('another', opts, signal)).rejects.toThrow(/replay only/);
  });
  it('keys on every option: a different date range is a different request', () => {
    expect(requestKey('q', opts)).not.toBe(requestKey('q', { ...opts, startDate: '2024-01-01' }));
    expect(requestKey('q', { responseLength: 500, maxNumResults: 5 })).toBe(requestKey('q', opts));
  });
});
