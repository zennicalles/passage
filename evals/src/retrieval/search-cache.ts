// A ValyuClient that saves every response to disk and serves an identical request from disk the next time.
// Why this is honest: Valyu itself returns an identical request from its cache with identical results (tested
// 11 Dec: same results, 0.6 s instead of 12 s) but charges it again. So replaying costs us nothing and changes
// nothing. A saved response keeps the cost Valyu charged the first time, so an arm's cost reads the same whether
// it ran live or from disk; what the harness really spent is counted separately in `liveSpentUsd`.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { valyuWorstCaseUsd } from '@research-service/providers';
import type { ValyuClient, ValyuSearchOptions, ValyuSearchResponse } from '@research-service/shared';

export interface SearchCache extends ValyuClient {
  hits: number;
  misses: number;
  liveSpentUsd: number;
}

export function requestKey(query: string, options: ValyuSearchOptions): string {
  const { maxPrice: _ignored, ...rest } = options; // set by the client from the worst case; not part of the question asked
  const sorted = Object.fromEntries(Object.entries(rest).sort(([a], [b]) => a.localeCompare(b)));
  return createHash('sha256').update(JSON.stringify({ query, options: sorted })).digest('hex').slice(0, 24);
}

/**
 * live = null means replay only: a request that was never saved throws, so a replay run can never spend.
 * The budget sees the same worst cases in a replay as in the original run (the providers package's estimator by default),
 * so a replay takes the same path.
 */
export function createSearchCache(dir: string, live: ValyuClient | null, worstCaseUsd: ValyuClient['worstCaseUsd'] = valyuWorstCaseUsd): SearchCache {
  mkdirSync(dir, { recursive: true });
  const cache: SearchCache = {
    hits: 0,
    misses: 0,
    liveSpentUsd: 0,
    worstCaseUsd: (options) => (live ? live.worstCaseUsd(options) : worstCaseUsd(options)),
    async search(query, options, signal) {
      const file = join(dir, `${requestKey(query, options)}.json`);
      if (existsSync(file)) {
        cache.hits++;
        return (JSON.parse(readFileSync(file, 'utf8')) as { response: ValyuSearchResponse }).response;
      }
      if (!live) throw new Error(`replay only: no saved response for "${query.slice(0, 80)}"`);
      cache.misses++;
      const response = await live.search(query, options, signal);
      cache.liveSpentUsd += response.costUsd;
      writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), query, options, response }) + '\n');
      return response;
    },
  };
  return cache;
}
