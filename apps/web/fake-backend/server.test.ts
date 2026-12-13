import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isBlockedPort, listenForFetch } from '../tests/listen.ts';
import { createFakeBackend, loadExamples } from './server.ts';

// Every test starts a real HTTP server on a local port and fetches from it. That takes about 35 ms, but on a machine
// busy with other test runs the process can wait seconds to be scheduled, and the default 5 s limit once failed a
// test that was not wrong. The clock is faked, so no test waits on time; 20 s only stops a stalled process.
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

const KEY = 'test-key';
const TICK = 1000;
let clock = 0;
let server: Server;
let base: string;

async function start(extra: Partial<Parameters<typeof createFakeBackend>[0]> = {}) {
  server = createFakeBackend({ apiKey: KEY, tickMs: TICK, allowSimulatedFailures: true, now: () => clock, ...extra });
  base = `http://127.0.0.1:${await listenForFetch(server)}`;
}

const auth = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' };
// Every POST carries an Idempotency-Key, as the site always sends one; a test passes its own to replay a request.
const post = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/tasks`, { method: 'POST', headers: { ...auth, 'idempotency-key': randomUUID(), ...headers }, body: JSON.stringify(body) });
const get = (path: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers: { ...auth, ...headers } });

beforeEach(async () => { clock = 1_000_000; await start(); });
afterEach(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('fake backend', () => {
  it('takes a new task without an Idempotency-Key, as the real API does: each such POST is a new task', async () => {
    const plain = () => fetch(`${base}/tasks`, { method: 'POST', headers: { ...auth, 'x-client-id': 'c0' }, body: JSON.stringify({ question: 'Does drug X reduce outcome Y?' }) });
    const a = await plain();
    const b = await plain();
    expect([a.status, b.status]).toEqual([202, 202]);
    expect((await a.json()).task.id).not.toBe((await b.json()).task.id);
  });
  it('refuses a malformed Idempotency-Key with the real API\'s words', async () => {
    const res = await post({ question: 'Does drug X reduce outcome Y?' }, { 'idempotency-key': 'has spaces in it' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: 'validation_failed', message: 'Idempotency-Key must be 1-128 letters, digits or ._:- (a UUID works).' } });
  });

  it('answers health without a key', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
  });

  it('refuses a request with no key', async () => {
    const res = await fetch(`${base}/tasks/abc`);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('unauthorized');
  });

  it('creates a queued task and replays the same idempotency key', async () => {
    const first = await post({ question: 'Does drug X reduce outcome Y?' }, { 'idempotency-key': 'k1', 'x-client-id': 'c1' });
    expect(first.status).toBe(202);
    const { task } = await first.json();
    expect(task.status).toBe('queued');

    const again = await post({ question: 'Does drug X reduce outcome Y?' }, { 'idempotency-key': 'k1', 'x-client-id': 'c1' });
    expect(again.status).toBe(200);
    expect((await again.json()).task.id).toBe(task.id);

    const conflict = await post({ question: 'A different question entirely' }, { 'idempotency-key': 'k1', 'x-client-id': 'c1' });
    expect(conflict.status).toBe(409);
  });

  it('rejects a question that is too short', async () => {
    const res = await post({ question: 'short' });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('validation_failed');
  });

  it('moves from queued through running to completed with a linked report', async () => {
    const { task } = await (await post({ question: 'Does drug X reduce outcome Y?' })).json();
    const at = async (ticks: number) => { clock = 1_000_000 + ticks * TICK; return (await get(`/tasks/${task.id}`)).json(); };

    expect((await at(0.5)).status).toBe('queued');
    const running = await at(3);
    expect(running.status).toBe('running');
    expect(running.progress.stage).toBe('searching');
    expect(running.pollAfterMs).toBe(2000);

    const done = await at(8);
    expect(done.status).toBe('completed');
    expect(done.outcome).toBe('complete');
    expect(done.pollAfterMs).toBe(0);
    expect(done.report.markdown).toMatch(/\[P1\]\(https:\/\/example\.org\//);
    expect(done.sources.length).toBeGreaterThan(0);
  });

  it.each(['provider_error', 'timeout'] as const)('ends a simulated %s as a visible failure', async (reason) => {
    const { task } = await (await post({ question: 'Does drug X reduce outcome Y?', options: { simulateFailure: reason } })).json();
    clock += 10 * TICK;
    const view = await (await get(`/tasks/${task.id}`)).json();
    expect(view.status).toBe('failed');
    expect(view.outcome).toBe(reason);
    expect(view.simulated).toBe(true);
    expect(view.error.message).toMatch(/^Simulated: /);
    expect(view.report).toBeUndefined();
  });

  it('ends a simulated no_sources as "nothing found": completed, a code-written report, no search, no cost', async () => {
    const { task } = await (await post({ question: 'Does drug X reduce outcome Y?', options: { simulateFailure: 'no_sources' } })).json();
    clock += 10 * TICK;
    const view = await (await get(`/tasks/${task.id}`)).json();
    expect(view.status).toBe('completed');
    expect(view.outcome).toBe('no_evidence');
    expect(view.simulated).toBe(true);
    expect(view.sources).toEqual([]);
    expect(view.progress.searches).toEqual([]);
    expect(view.costUsd).toBe(0);
    expect(view.report.markdown).toMatch(/^This is a simulated result: no search was run/);
  });

  it('refuses a simulated failure when the server flag is off', async () => {
    server.close();
    await start({ allowSimulatedFailures: false });
    const res = await post({ question: 'Does drug X reduce outcome Y?', options: { simulateFailure: 'timeout' } });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('simulation_disabled');
  });

  it('answers 304 when nothing changed and 200 when something did', async () => {
    const { task } = await (await post({ question: 'Does drug X reduce outcome Y?' })).json();
    const first = await get(`/tasks/${task.id}`);
    const etag = first.headers.get('etag')!;
    expect(etag).toBeTruthy();
    expect((await get(`/tasks/${task.id}`, { 'if-none-match': etag })).status).toBe(304);
    clock += 3 * TICK;
    expect((await get(`/tasks/${task.id}`, { 'if-none-match': etag })).status).toBe(200);
  });

  it('lists only this browser\'s tasks, but ?ids= reads any task', async () => {
    const mine = (await (await post({ question: 'Does drug X reduce outcome Y?' }, { 'x-client-id': 'me' })).json()).task;
    const theirs = (await (await post({ question: 'Does drug W reduce outcome V?' }, { 'x-client-id': 'them' })).json()).task;
    const list = await (await get('/tasks?limit=20', { 'x-client-id': 'me' })).json();
    expect(list.tasks.map((t: { id: string }) => t.id)).toEqual([mine.id]);
    const byIds = await (await get(`/tasks?ids=${theirs.id}`)).json();
    expect(byIds.tasks[0].id).toBe(theirs.id);
  });
});

describe('finished examples', () => {
  it('serves the real PCSK9 example unchanged, with an ETag, and lists it by id', async () => {
    const examples = loadExamples();
    const server = createFakeBackend({ apiKey: 'k', tickMs: 1000, allowSimulatedFailures: true, examples });
    const base = `http://127.0.0.1:${await listenForFetch(server)}`;
    const auth = { authorization: 'Bearer k' };
    try {
      const one = await fetch(`${base}/tasks/sample-pcsk9`, { headers: auth });
      expect(one.status).toBe(200);
      expect(await one.json()).toEqual(examples.find((e) => e.id === 'sample-pcsk9'));
      const again = await fetch(`${base}/tasks/sample-pcsk9`, { headers: { ...auth, 'if-none-match': one.headers.get('etag')! } });
      expect(again.status).toBe(304);
      const list = await (await fetch(`${base}/tasks?ids=sample-pcsk9,missing`, { headers: auth })).json() as { tasks: { id: string; status: string }[] };
      expect(list.tasks).toEqual([expect.objectContaining({ id: 'sample-pcsk9', status: 'completed' })]);
    } finally {
      server.close();
    }
  });
});

describe('test server port', () => {
  it('knows the ports fetch refuses', () => {
    for (const port of [1719, 1720, 1723, 2049, 3659, 4045, 5060, 5061, 6000, 6566, 6665, 6669, 6697, 10080]) expect(isBlockedPort(port)).toBe(true);
    for (const port of [3000, 8787, 49152, 65535]) expect(isBlockedPort(port)).toBe(false);
  });

  it('closes a port fetch would refuse and listens again on another', async () => {
    const own = createFakeBackend({ apiKey: KEY, tickMs: TICK, allowSimulatedFailures: true });
    const seen: number[] = [];
    try {
      const port = await listenForFetch(own, 20, (p) => { seen.push(p); return seen.length === 1; });
      expect(seen).toHaveLength(2);
      expect(port).toBe(seen[1]);
      expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => own.close(() => resolve()));
    }
  });
});
