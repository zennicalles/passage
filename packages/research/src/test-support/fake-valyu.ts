// An in-process ValyuClient that answers from the saved responses in fixtures/valyu, for pipeline tests that need
// real search results. Tests of the HTTP client itself (timeouts, status codes, retries) use providers' fake server.
import { valyuWorstCaseUsd } from '@research-service/providers';
import type { ProviderFailure, ValyuClient, ValyuSearchOptions, ValyuSearchResponse } from '@research-service/shared';
import { fixtureIndex, loadFixture } from './fixtures.ts';

export interface FakeCall {
  query: string;
  options: ValyuSearchOptions;
}

/** A Valyu client that answers saved queries with their saved responses, any other query with 0 results. */
export function fakeValyu(overrides: Record<string, ProviderFailure | ValyuSearchResponse> = {}): ValyuClient & { calls: FakeCall[] } {
  const saved = new Map<string, ValyuSearchResponse>();
  for (const f of fixtureIndex) {
    const body = loadFixture(f.file);
    if (!body.success) continue;
    saved.set(f.query, {
      txId: typeof body.tx_id === 'string' ? body.tx_id : null,
      results: body.results ?? [],
      costUsd: f.costUsd,
      warnings: body.warnings ?? [],
      ms: 1000,
      attempts: 1,
    });
  }
  const calls: FakeCall[] = [];
  return {
    calls,
    worstCaseUsd: valyuWorstCaseUsd,
    async search(query, options) {
      calls.push({ query, options });
      const o = overrides[query];
      if (o && 'kind' in o) throw o;
      return structuredClone(o ?? saved.get(query) ?? { txId: null, results: [], costUsd: 0, warnings: [], ms: 500, attempts: 1 });
    },
  };
}
