import { getEventListeners } from 'node:events';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderFailure, type ValyuSearchOptions } from '@research-service/shared';
import { startFakeValyu, type FakeValyu, type FakeValyuFault } from './fake-valyu.ts';
import { meterScope } from './metering.ts';
import { createPacer, type Clock } from './pacer.ts';
import { classifyValyuError, createValyuClient, maxPriceFor, valyuWorstCaseUsd } from './valyu-client.ts';

/** Real time for timeouts, but retry waits are recorded and skipped so tests stay fast. */
function recordingClock() {
  const waits: number[] = [];
  const clock: Clock = { now: () => Date.now(), sleep: async (ms) => void waits.push(ms) };
  return { clock, waits };
}

const pubmed: ValyuSearchOptions = { includedSources: ['valyu/valyu-pubmed'], maxNumResults: 3, responseLength: 4000 };
const never = new AbortController().signal;

let fake: FakeValyu;
beforeEach(async () => {
  fake = await startFakeValyu();
});
afterEach(async () => {
  await fake.close();
});

function client(opts: { timeoutMs?: number } = {}) {
  const { clock, waits } = recordingClock();
  const valyu = createValyuClient({ apiKey: 'test-key', baseUrl: fake.baseUrl, clock, pacer: createPacer(0, clock), ...opts });
  return { valyu, waits };
}

function faultOnCalls(...faults: (FakeValyuFault | undefined)[]) {
  fake.setFaults(({ index }) => faults[index]);
}

async function failureOf(promise: Promise<unknown>): Promise<ProviderFailure> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProviderFailure);
  return error as ProviderFailure;
}

describe('valyu client against the fake, through the real valyu-js', () => {
  it('returns the results and the cost Valyu charged, and sends a max_price Valyu accepts', async () => {
    const { valyu } = client();
    const r = await valyu.search('semaglutide cardiovascular outcomes', pubmed, never);
    expect(r.results).toHaveLength(3);
    expect(r.costUsd).toBeCloseTo(fake.totalChargedUsd(), 10);
    expect(r.attempts).toBe(1);
    expect(fake.calls[0]!.body.max_price).toBe(maxPriceFor(pubmed));
    expect(fake.calls[0]!.body.response_length).toBe(4000);
  });

  it('records Valyu\'s transaction id and charge as the call\'s receipt, free retries counted', async () => {
    faultOnCalls({ status: 429, retryAfter: 1 });
    const meter = meterScope();
    const r = await meter.run(() => client().valyu.search('semaglutide cardiovascular outcomes', pubmed, never));
    expect(meter.receipts).toEqual([{ provider: 'valyu', id: r.txId, costUsd: r.costUsd, ms: expect.any(Number), attempts: 2, outcome: 'ok' }]);
    expect(r.txId).toBe(fake.charges[0]!.txId);
  });

  it('retries a 429 after Retry-After, and is not charged for it', async () => {
    faultOnCalls({ status: 429, retryAfter: 2 }, { status: 429, retryAfter: 2 });
    const { valyu, waits } = client();
    const r = await valyu.search('q with rate limits', pubmed, never);
    expect(r.attempts).toBe(3);
    expect(waits).toEqual([2000, 2000]);
    expect(fake.charges).toHaveLength(1);
  });

  it('gives up on 429 after 3 attempts, as a failure that cost nothing', async () => {
    fake.setFaults(() => ({ status: 429, retryAfter: 1 }));
    const f = await failureOf(client().valyu.search('always limited', pubmed, never));
    expect([f.kind, f.attempts, f.possiblyCharged]).toEqual(['rate_limited', 3, false]);
    expect(fake.calls).toHaveLength(3);
  });

  it('treats a 403 with no code as a rate limit, waiting 5 s', async () => {
    faultOnCalls({ status: 403 });
    const { valyu, waits } = client();
    await valyu.search('forbidden under load', pubmed, never);
    expect(waits).toEqual([5000]);
  });

  it.each([
    [{ status: 402, code: 'insufficient_credits' }, 'out_of_credit', false],
    [{ status: 403, code: 'tier_insufficient' }, 'rejected', false],
    [{ status: 400 }, 'rejected', false],
    [{ status: 500 }, 'server', true],
  ] as const)('%o fails at once as %s (possibly charged: %s)', async (fault, kind, possiblyCharged) => {
    fake.setFaults(() => fault);
    const f = await failureOf(client().valyu.search('one fault', pubmed, never));
    expect(f.kind).toBe(kind);
    expect(f.possiblyCharged).toBe(possiblyCharged);
    expect(f.attempts).toBe(1);
    expect(f.httpStatus).toBe(fault.status);
    if ('code' in fault) expect(f.code).toBe(fault.code);
    expect(fake.calls).toHaveLength(1);
  });

  it('cuts a hung request at its timeout, as possibly charged', async () => {
    fake.setFaults(() => ({ hang: true }));
    const started = Date.now();
    const f = await failureOf(client({ timeoutMs: 300 }).valyu.search('hangs', pubmed, never));
    expect([f.kind, f.possiblyCharged, f.attempts]).toEqual(['timeout', true, 1]);
    expect(Date.now() - started).toBeLessThan(2500);
  });

  it("leaves no abort listener on the task's signal once its searches end", async () => {
    const task = new AbortController();
    const valyu = client().valyu;
    await Promise.all(Array.from({ length: 12 }, (_, i) => valyu.search(`listener ${i}`, pubmed, task.signal)));
    expect(getEventListeners(task.signal, 'abort')).toHaveLength(0);
  });

  it('reports a response lost after the charge as a network failure that may have cost money', async () => {
    fake.setFaults(() => ({ chargeThenDrop: true }));
    const f = await failureOf(client().valyu.search('charged then dropped', pubmed, never));
    expect([f.kind, f.possiblyCharged, f.attempts]).toEqual(['network', true, 1]);
    expect(f.code).toMatch(/^[A-Z][A-Z0-9_]+$/); // the system error, so a log says why
    expect(fake.charges).toHaveLength(1);
  });

  it('retries a refused connection for free, then fails as not charged', async () => {
    const { clock, waits } = recordingClock();
    const valyu = createValyuClient({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1/v1', clock, pacer: createPacer(0, clock) });
    const f = await failureOf(valyu.search('nobody listening', pubmed, never));
    expect([f.kind, f.possiblyCharged, f.attempts]).toEqual(['network', false, 3]);
    expect(waits).toEqual([1000, 1000]);
  });

  it('stops waiting when the task aborts', async () => {
    fake.setFaults(() => ({ hang: true }));
    const abort = new AbortController();
    const pending = client({ timeoutMs: 10_000 }).valyu.search('hangs', pubmed, abort.signal);
    setTimeout(() => abort.abort(new Error('lease lost')), 50);
    await expect(pending).rejects.toThrow('lease lost');
  });

  it('keeps Valyu\'s error text on a successful search as a notice, not a failure', async () => {
    const fixtureFake = await startFakeValyu({
      fixtures: [{ query: 'with notice', body: { results: [], warnings: [{ type: 'source_unavailable', message: 'skipped' }] } }],
    });
    try {
      const { clock } = recordingClock();
      const valyu = createValyuClient({ apiKey: 'k', baseUrl: fixtureFake.baseUrl, clock, pacer: createPacer(0, clock) });
      const r = await valyu.search('with notice', pubmed, never);
      expect(r.results).toEqual([]);
      expect(r.warnings).toEqual([{ type: 'source_unavailable', message: 'skipped' }]);
    } finally {
      await fixtureFake.close();
    }
  });
});

describe('pacer', () => {
  it('spaces starts at least the gap apart, in arrival order', async () => {
    let t = 0;
    const slept: number[] = [];
    const clock: Clock = { now: () => t, sleep: async (ms) => void slept.push(ms) };
    const pacer = createPacer(1000, clock);
    await Promise.all([pacer.next(), pacer.next(), pacer.next()]);
    expect(slept).toEqual([1000, 2000]);
    t = 5000;
    await pacer.next();
    expect(slept).toEqual([1000, 2000]);
  });
});

describe('prices', () => {
  it('reserves every result asked for at the dearest named dataset', () => {
    expect(valyuWorstCaseUsd({ includedSources: ['valyu/valyu-pubmed', 'valyu/valyu-clinical-trials'], maxNumResults: 10, responseLength: 'short' })).toBeCloseTo(0.05);
  });

  it('prices an unknown dataset or an unscoped search at the dearest known', () => {
    expect(valyuWorstCaseUsd({ includedSources: ['valyu/new-thing'], maxNumResults: 2, responseLength: 'short' })).toBe(0.016);
    expect(valyuWorstCaseUsd({ maxNumResults: 2, responseLength: 'short' })).toBe(0.016);
  });

  // The lowest max_price Valyu accepted, by results asked for (our probes, 12 Dec 2026).
  const trials = ['valyu/valyu-clinical-trials'];
  it.each([
    ['pubmed', { includedSources: ['valyu/valyu-pubmed'] }, [[2, 0.94], [3, 0.94], [4, 1.88], [5, 1.88], [6, 2.81], [8, 3.75], [10, 4.69], [20, 9.38]]],
    ['trials', { includedSources: trials }, [[2, 0.94], [4, 1.88], [5, 1.88], [6, 2.81], [10, 4.69]]],
    ['pubmed+trials', { includedSources: ['valyu/valyu-pubmed', ...trials] }, [[2, 0.94], [4, 1.88], [5, 1.88], [6, 2.81], [10, 4.69]]],
    ['web', { searchType: 'web' as const }, [[2, 1.25], [4, 2.5], [5, 3.12], [6, 3.75], [10, 6.25]]],
  ] as const)('sends a max_price Valyu accepts for %s', (_name, scope, table) => {
    for (const [n, needed] of table) {
      const options: ValyuSearchOptions = { ...scope, includedSources: 'includedSources' in scope ? [...scope.includedSources] : undefined, maxNumResults: n, responseLength: 4000 };
      expect(maxPriceFor(options)).toBeGreaterThanOrEqual(needed);
    }
  });
});

describe('classifyValyuError', () => {
  it.each([
    ['[http 402 spend_cap_reached] Cap reached', undefined, 'out_of_credit'],
    ['[http 503] Unavailable', undefined, 'server'],
    ['[net ECONNREFUSED] connect ECONNREFUSED', undefined, 'refused'],
    ['[net ECONNRESET] socket hang up', undefined, 'network'],
    ['timeout of 300ms exceeded', undefined, 'timeout'],
    ['slow down', { retryAfter: 3 }, 'rate_limited'],
  ] as const)('%s → %s', (text, rateLimit, kind) => {
    expect(classifyValyuError(text, rateLimit).kind).toBe(kind);
  });
});
