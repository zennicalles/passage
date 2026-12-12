// A local test server that fetch() can reach. Asked for any free port, the system may hand out one that fetch
// refuses with "bad port" (the Fetch standard blocks a list of ports, such as 6000 and 10080). That happens on a
// machine whose dynamic port range starts low, as Windows' can (here it starts at 1024).
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * The ports Node's fetch() refuses with "bad port". Read from Node 24 itself on 12 Dec 2026, by fetching every port
 * from 1 to 65535 at a host that never resolves: a blocked port fails before any lookup. listen.test.ts checks
 * each entry, and its neighbours, against fetch() on every run.
 */
export const FETCH_BLOCKED_PORTS: ReadonlySet<number> = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109,
  110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530,
  531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045,
  4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** What listenForFetch needs from a server, so a test can play the system's part. */
export type ListeningServer = Pick<Server, 'listen' | 'address' | 'close' | 'once' | 'off'>;

/** Listens on a free port on host that fetch() will connect to, and returns it. A blocked port is given back. */
export async function listenForFetch(server: ListeningServer, host = '127.0.0.1'): Promise<number> {
  for (;;) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const { port } = server.address() as AddressInfo;
    if (!FETCH_BLOCKED_PORTS.has(port)) return port;
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}
