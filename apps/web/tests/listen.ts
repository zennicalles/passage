// Starts a test server on a port that fetch will call. listen(0) takes any free port the OS offers, and on a machine
// whose dynamic range starts low (1024 here, not Windows' usual 49152) that can be one the Fetch standard blocks
// ("bad port"), so fetch refuses it. Such a port is closed and another one taken.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** The ports the Fetch standard blocks (fetch.spec.whatwg.org, "bad port"). */
const BLOCKED = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110,
  111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

export function isBlockedPort(port: number): boolean {
  return BLOCKED.has(port);
}

/** Listens on a free port fetch accepts and returns it. Gives up after 20 tries, which a free port never needs.
 *  `blocked` is the port test; a test passes its own to check the retry. */
export async function listenForFetch(server: Server, tries = 20, blocked: (port: number) => boolean = isBlockedPort): Promise<number> {
  for (let i = 0; i < tries; i++) {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
    });
    const { port } = server.address() as AddressInfo;
    if (!blocked(port)) return port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  throw new Error(`no port fetch accepts after ${tries} tries`);
}
