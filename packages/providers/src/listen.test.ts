// listenForFetch: a test server never ends up on a port fetch() refuses.
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { FETCH_BLOCKED_PORTS, listenForFetch, type ListeningServer } from './listen.ts';

/** "bad port" or not, asked of Node's own fetch at a host that never resolves: a blocked port fails before any lookup. */
async function fetchRefuses(port: number): Promise<boolean> {
  try {
    await fetch(`http://port-check.invalid:${port}/`);
    return false;
  } catch (error) {
    const e = error as { message?: string; cause?: { message?: string } };
    return (e.cause?.message ?? e.message) === 'bad port';
  }
}

/** A server whose "system" hands out the given ports in order. */
function scriptedServer(ports: number[]) {
  const handedOut: number[] = [];
  let current = 0;
  const server = {
    listen: (_port: number, _host: string, done: () => void) => {
      current = ports[handedOut.length]!;
      handedOut.push(current);
      queueMicrotask(done);
      return server;
    },
    address: () => ({ port: current, address: '127.0.0.1', family: 'IPv4' }),
    close: (done: (error?: Error) => void) => {
      queueMicrotask(() => done());
      return server;
    },
    once: () => server,
    off: () => server,
  };
  return { server: server as unknown as ListeningServer, handedOut };
}

describe('listenForFetch', () => {
  it("matches Node's fetch: every listed port is refused, and the ports beside each are not", async () => {
    const listed = [...FETCH_BLOCKED_PORTS];
    const beside = [...new Set(listed.flatMap((p) => [p - 1, p + 1]))].filter((p) => p >= 1 && p <= 65535 && !FETCH_BLOCKED_PORTS.has(p));
    const refused = await Promise.all(listed.map(fetchRefuses));
    const besideRefused = await Promise.all(beside.map(fetchRefuses));
    expect(listed.filter((_, i) => !refused[i])).toEqual([]);
    expect(beside.filter((_, i) => besideRefused[i])).toEqual([]);
    // About 250 fetches: well under a second on an idle machine, several seconds beside other test runs.
  }, 30_000);

  it('gives a blocked port back and listens again until it has one fetch accepts', async () => {
    const { server, handedOut } = scriptedServer([6000, 10080, 41234]);
    await expect(listenForFetch(server)).resolves.toBe(41234);
    expect(handedOut).toEqual([6000, 10080, 41234]);
  });

  it('serves fetch on the port it returns', async () => {
    const server = createServer((_req, res) => res.end('ok'));
    const port = await listenForFetch(server);
    try {
      expect(FETCH_BLOCKED_PORTS.has(port)).toBe(false);
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
