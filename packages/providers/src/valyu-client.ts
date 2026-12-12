// The one place that calls Valyu. valyu-js 2.13.1 has three habits we must undo (tested against a fake server,
// 11 Dec 2026): search() has no timeout, it never throws and hides the HTTP status (a 402 and a 500 look the
// same), and it retries 429 by itself. This file sets a timeout, puts the status into the error text, turns the
// SDK's own retry off, and paces request starts.
import { Valyu } from 'valyu-js';
import {
  ProviderFailure,
  type ValyuClient,
  type ValyuSearchOptions,
  type ValyuSearchResponse,
} from '@research-service/shared';
import { createPacer, realClock, type Clock, type Pacer } from './pacer.ts';
import { VALYU_MAX_PRICE_PER_RESULT_USD, VALYU_PRICE_PER_RESULT_USD } from './prices.ts';

export interface ValyuClientConfig {
  apiKey: string;
  /** Point the real SDK at the fake server in tests. */
  baseUrl?: string;
  /** Per attempt. */
  timeoutMs?: number;
  pacer?: Pacer;
  clock?: Clock;
}

/** Free retries only: Valyu never charges a 429, and a refused connection never reached it. */
const MAX_FREE_ATTEMPTS = 3;
/** Wait after a 429 or an un-coded 403 when Valyu gives no Retry-After. */
const RATE_LIMIT_WAIT_MS = 5_000;
const REFUSED_WAIT_MS = 1_000;

// The SDK keeps its axios instance in a field its types mark private. We use it for two things only: a timeout
// and an error interceptor. valyu-js is pinned at 2.13.1, and a test fails if the field disappears.
interface AxiosLike {
  defaults: { timeout?: number };
  interceptors: { response: { use(ok: (r: unknown) => unknown, fail: (e: AxiosErrorLike) => never): unknown } };
}
interface AxiosErrorLike {
  code?: string;
  message: string;
  response?: { status: number; data?: unknown };
}

function attachAdapter(valyu: Valyu, timeoutMs: number): void {
  const axios = (valyu as unknown as { client?: AxiosLike }).client;
  if (!axios?.interceptors) throw new Error('valyu-js no longer exposes its HTTP client; check the pinned version');
  axios.defaults.timeout = timeoutMs;
  axios.interceptors.response.use(
    (r) => r,
    (e) => {
      // The SDK reports body.error (or e.message) as its only error text, so the status goes in front of it.
      if (e.response && e.response.status !== 429) {
        const data = (e.response.data && typeof e.response.data === 'object' ? e.response.data : {}) as Record<string, unknown>;
        const code = typeof data.code === 'string' ? ` ${data.code}` : '';
        const text = typeof data.error === 'string' ? data.error : typeof data.message === 'string' ? data.message : '';
        e.response.data = { ...data, error: `[http ${e.response.status}${code}] ${text}` };
      } else if (!e.response) {
        e.message = `[net ${e.code ?? 'UNKNOWN'}] ${e.message}`;
      }
      throw e;
    },
  );
}

type Classified =
  | { kind: 'rate_limited'; waitMs: number; httpStatus: number }
  | { kind: 'refused' }
  | { kind: 'rejected' | 'out_of_credit' | 'server'; httpStatus: number; code?: string }
  | { kind: 'timeout' | 'network' };

/** Reads the error text the interceptor shaped. Exported for its unit test. */
export function classifyValyuError(error: string | undefined, rateLimit: { retryAfter?: number } | undefined): Classified {
  if (rateLimit) return { kind: 'rate_limited', httpStatus: 429, waitMs: retryAfterMs(rateLimit.retryAfter) };
  const http = /^\[http (\d{3})(?: ([a-z_]+))?\]/.exec(error ?? '');
  if (http) {
    const httpStatus = Number(http[1]);
    const code = http[2];
    // Valyu's search page says an over-limit request can get a 403 with no code (its overview says 429). Treat it as a rate limit.
    if (httpStatus === 403 && !code) return { kind: 'rate_limited', httpStatus, waitMs: RATE_LIMIT_WAIT_MS };
    if (httpStatus === 402) return { kind: 'out_of_credit', httpStatus, ...(code ? { code } : {}) };
    if (httpStatus >= 500) return { kind: 'server', httpStatus, ...(code ? { code } : {}) };
    return { kind: 'rejected', httpStatus, ...(code ? { code } : {}) };
  }
  const net = /^\[net ([A-Z_]+)\]/.exec(error ?? '');
  if (net?.[1] === 'ECONNREFUSED') return { kind: 'refused' };
  if (net?.[1] === 'ECONNABORTED' || net?.[1] === 'ETIMEDOUT' || /timeout of \d+ms exceeded/.test(error ?? '')) {
    return { kind: 'timeout' };
  }
  return { kind: 'network' };
}

function retryAfterMs(seconds: number | undefined): number {
  return typeof seconds === 'number' && seconds > 0 ? Math.min(seconds * 1000, 30_000) : RATE_LIMIT_WAIT_MS;
}

export function valyuWorstCaseUsd(options: ValyuSearchOptions): number {
  const sources = options.includedSources ?? [];
  const perResult =
    sources.length > 0
      ? Math.max(...sources.map((s) => VALYU_PRICE_PER_RESULT_USD[s] ?? VALYU_MAX_PRICE_PER_RESULT_USD))
      : options.searchType === 'web'
        ? VALYU_PRICE_PER_RESULT_USD.web!
        : VALYU_MAX_PRICE_PER_RESULT_USD;
  // INTERIM: one result more than asked for. Valyu's own pre-check wanted 1.88 for 5 PubMed results (6 × the price)
  // but 0.94 for 3 (3 ×), seen by research on real calls on 12 Dec; its exact rule is not known yet. The reservation
  // and max_price move together, so the cap still covers anything Valyu may charge under the max_price we send.
  return (options.maxNumResults + 1) * perResult;
}

/** Valyu's max_price is dollars per 1,000 such requests: our worst case × 1,000, rounded up to the cent. */
export function maxPriceFor(options: ValyuSearchOptions): number {
  return Math.ceil(valyuWorstCaseUsd(options) * 1000 * 100) / 100;
}

export function createValyuClient(config: ValyuClientConfig): ValyuClient {
  const timeoutMs = config.timeoutMs ?? 30_000;
  const clock = config.clock ?? realClock;
  const pacer = config.pacer ?? createPacer(1_000, clock);
  const valyu = new Valyu(config.apiKey, config.baseUrl ?? 'https://api.valyu.ai/v1', { maxRateLimitRetries: 0 });
  attachAdapter(valyu, timeoutMs);

  async function oneAttempt(query: string, options: ValyuSearchOptions, signal: AbortSignal) {
    const call = valyu.search(query, { ...options, maxPrice: options.maxPrice ?? maxPriceFor(options) });
    // A second timer in case a slow body outlives axios's own timeout. An abort leaves the request running; the
    // engine then counts it as possibly charged.
    let timer: NodeJS.Timeout | undefined;
    const guard = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ProviderFailure('valyu', 'timeout', true, 1)), timeoutMs + 2_000);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    try {
      return await Promise.race([call, guard]);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    worstCaseUsd: valyuWorstCaseUsd,

    async search(query, options, signal) {
      for (let attempt = 1; ; attempt++) {
        signal.throwIfAborted();
        await pacer.next(signal);
        const started = clock.now();
        const r = await oneAttempt(query, options, signal);
        if (r.success) {
          const response: ValyuSearchResponse = {
            txId: r.tx_id,
            results: r.results as ValyuSearchResponse['results'],
            costUsd: r.total_deduction_dollars ?? 0,
            warnings: (r.warnings ?? []).map((w) => ({ type: w.type, message: w.message })),
            ms: clock.now() - started,
            attempts: attempt,
          };
          if (r.error) response.notice = r.error;
          return response;
        }
        const failure = classifyValyuError(r.error, r.rateLimit);
        const free = failure.kind === 'rate_limited' || failure.kind === 'refused';
        if (free && attempt < MAX_FREE_ATTEMPTS) {
          await clock.sleep(failure.kind === 'rate_limited' ? failure.waitMs : REFUSED_WAIT_MS, signal);
          continue;
        }
        switch (failure.kind) {
          case 'rate_limited':
            throw new ProviderFailure('valyu', 'rate_limited', false, attempt, failure.httpStatus);
          case 'refused':
            throw new ProviderFailure('valyu', 'network', false, attempt);
          case 'timeout':
          case 'network':
            throw new ProviderFailure('valyu', failure.kind, true, attempt);
          default:
            // Valyu's docs say 402 and 4xx are not charged; they do not say so for 5xx, so a 5xx counts as possibly charged.
            throw new ProviderFailure('valyu', failure.kind, failure.kind === 'server', attempt, failure.httpStatus, failure.code);
        }
      }
    },
  };
}
