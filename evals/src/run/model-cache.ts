// A ModelClient that saves every reply and serves an identical request from disk the next time, so a run can be
// replayed exactly at $0. Needed because a model does not give the same answer twice, even at temperature 0.
// A saved reply keeps the cost it had when it was made, so a replayed run reports the same costs as the original;
// what the harness really spent is counted separately in `liveSpentUsd`.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { haikuWorstCaseUsd } from '@research-service/providers';
import type { ModelClient, ModelRequest, ModelResponse } from '@research-service/shared';

export interface ModelCache extends ModelClient {
  hits: number;
  misses: number;
  liveSpentUsd: number;
}

export function modelRequestKey(request: ModelRequest): string {
  const { system, prompt, maxOutputTokens, responseSchema, temperature } = request;
  return createHash('sha256')
    .update(JSON.stringify({ system, prompt, maxOutputTokens, responseSchema: responseSchema ?? null, temperature: temperature ?? null }))
    .digest('hex')
    .slice(0, 24);
}

/** live = null means replay only: a request that was never saved throws, so a replay can never spend. */
export function createModelCache(dir: string, live: ModelClient | null, worstCaseUsd: ModelClient['worstCaseUsd'] = haikuWorstCaseUsd): ModelCache {
  mkdirSync(dir, { recursive: true });
  const estimate = live ? live.worstCaseUsd.bind(live) : worstCaseUsd;
  const cache: ModelCache = {
    hits: 0,
    misses: 0,
    liveSpentUsd: 0,
    // The budget must see the same worst cases as the original run, or a replay could take a different path.
    worstCaseUsd: estimate,
    async generate(request, signal) {
      const file = join(dir, `${modelRequestKey(request)}.json`);
      if (existsSync(file)) {
        cache.hits++;
        return (JSON.parse(readFileSync(file, 'utf8')) as { response: ModelResponse }).response;
      }
      if (!live) throw new Error('replay only: no saved reply for this model request');
      cache.misses++;
      const response = await live.generate(request, signal);
      cache.liveSpentUsd += response.costUsd;
      writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), request, response }) + '\n');
      return response;
    },
  };
  return cache;
}
