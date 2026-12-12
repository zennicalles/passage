// A stand-in for Valyu's search endpoint, run as a real HTTP server so the tests drive the real valyu-js SDK.
// It keeps its own list of charges, so a test can prove "each search charged once" from Valyu's side, not ours.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { listenForFetch } from './listen.ts';
import { VALYU_MAX_PRICE_PER_RESULT_USD, VALYU_PRICE_PER_RESULT_USD } from './prices.ts';

/** What to do to one request. Several can combine: a delay, then a status. */
export interface FakeValyuFault {
  /** Answer with this HTTP status instead of results (429, 402, 403, 500, ...). */
  status?: number;
  /** Valyu's machine-readable code, e.g. 'insufficient_credits'. */
  code?: string;
  /** Seconds, sent as the Retry-After header and body field on a 429. */
  retryAfter?: number;
  delayMs?: number;
  /** Never answer. */
  hang?: boolean;
  /** Charge for the results, then cut the connection before answering: the "lost response after a paid call" fault. */
  chargeThenDrop?: boolean;
}

export interface FakeValyuCall {
  index: number;
  query: string;
  body: Record<string, unknown>;
  fault?: FakeValyuFault;
}

export interface FakeValyuCharge {
  txId: string;
  query: string;
  usd: number;
}

export interface FakeValyuOptions {
  /** Saved Valyu responses, served when the query matches exactly. Otherwise results are made up from the query. */
  fixtures?: { query: string; body: Record<string, unknown> }[];
  /** Called for each request; return a fault to apply to it. */
  faults?: (call: Omit<FakeValyuCall, 'fault'>) => FakeValyuFault | undefined;
}

export interface FakeValyu {
  baseUrl: string;
  calls: FakeValyuCall[];
  charges: FakeValyuCharge[];
  totalChargedUsd(): number;
  setFaults(faults: FakeValyuOptions['faults']): void;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let text = '';
    req.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
    req.on('end', () => {
      try {
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch (e) {
        reject(e as Error);
      }
    });
    req.on('error', reject);
  });
}

function priceOf(source: string): number {
  return VALYU_PRICE_PER_RESULT_USD[source] ?? VALYU_MAX_PRICE_PER_RESULT_USD;
}

/** Deterministic results for a query: up to 3, one per named dataset in turn. */
function madeUpResults(query: string, body: Record<string, unknown>): Record<string, unknown>[] {
  const sources = Array.isArray(body.included_sources) && body.included_sources.length > 0 ? (body.included_sources as string[]) : ['web'];
  const count = Math.min(Number(body.max_num_results ?? 10), 3);
  return Array.from({ length: count }, (_, i) => {
    const source = sources[i % sources.length]!;
    return {
      id: `fake-${i}`,
      title: `Result ${i + 1} for ${query}`,
      url: `https://example.org/${encodeURIComponent(query)}/${i}`,
      source,
      source_type: source === 'web' ? 'website' : 'paper',
      content: `Made-up passage ${i + 1} about ${query}. It reports a finding of ${10 + i}% in ${100 * (i + 1)} participants.`,
      publication_date: '2024-01-01',
      relevance_score: 0.9 - i * 0.1,
      price: priceOf(source),
      length: 100,
      metadata: {},
    };
  });
}

export async function startFakeValyu(options: FakeValyuOptions = {}): Promise<FakeValyu> {
  const calls: FakeValyuCall[] = [];
  const charges: FakeValyuCharge[] = [];
  let faults = options.faults;
  const fixtures = new Map((options.fixtures ?? []).map((f) => [f.query, f.body]));

  const server: Server = createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url?.endsWith('/search')) {
      res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ success: false, error: 'not found' }));
      return;
    }
    const body = await readBody(req);
    const query = String(body.query ?? '');
    const index = calls.length;
    const fault = faults?.({ index, query, body });
    calls.push({ index, query, body, ...(fault ? { fault } : {}) });

    if (fault?.hang) return;
    if (fault?.delayMs) await new Promise((r) => setTimeout(r, fault.delayMs));

    const json = (status: number, payload: unknown, headers: Record<string, string> = {}) =>
      res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(payload));

    if (fault?.status === 429) {
      const retryAfter = fault.retryAfter ?? 1;
      return json(429, { error: 'rate_limited', message: 'Search rate limit reached (fake).', retry_after: retryAfter }, { 'retry-after': String(retryAfter) });
    }
    if (fault?.status) {
      return json(fault.status, { success: false, error: `Fake error ${fault.status}`, ...(fault.code ? { code: fault.code } : {}) });
    }

    const fixture = fixtures.get(query);
    const results = fixture
      ? ((fixture.results as Record<string, unknown>[]) ?? []).slice(0, Number(body.max_num_results ?? 10))
      : madeUpResults(query, body);
    const costUsd = results.reduce((sum, r) => sum + priceOf(String(r.source)), 0);

    // Valyu checks the request's worst case against max_price before searching, and refuses with 400. Its exact
    // rule is not known yet (see valyuWorstCaseUsd); the fake checks results asked for × the dearest price.
    const sources = Array.isArray(body.included_sources) ? (body.included_sources as string[]) : [];
    const worstPerResult =
      sources.length > 0 ? Math.max(...sources.map(priceOf)) : body.search_type === 'web' ? priceOf('web') : VALYU_MAX_PRICE_PER_RESULT_USD;
    const needed = Number(body.max_num_results ?? 10) * worstPerResult * 1000;
    if (body.max_price !== undefined && Number(body.max_price) + 1e-9 < needed) {
      return json(400, { success: false, error: `Insufficient max_price. Search requires max_price >= ${needed.toFixed(2)} for your query` });
    }

    const txId = `tx_fake_${index}`;
    charges.push({ txId, query, usd: costUsd });
    if (fault?.chargeThenDrop) {
      req.socket.destroy();
      return;
    }
    json(200, {
      success: true,
      error: '',
      tx_id: txId,
      query,
      results,
      results_by_source: { web: 0, proprietary: results.length },
      total_deduction_dollars: costUsd,
      total_characters: 0,
      ...(fixture?.warnings ? { warnings: fixture.warnings } : {}),
    });
  });

  // valyu-js calls through axios's http adapter today, which has no port list; a caller using fetch() would.
  const port = await listenForFetch(server);
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    calls,
    charges,
    totalChargedUsd: () => charges.reduce((sum, c) => sum + c.usd, 0),
    setFaults: (f) => {
      faults = f;
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
