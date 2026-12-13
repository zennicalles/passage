// pnpm test:store: starts the Firestore emulator, runs every test (the workspace's and the website's, so the store,
// API, worker and worker-fault tests run too, none skipped) against it, and stops it. A path narrows it, e.g.
// `pnpm test:store apps/api/src`.
// Needs the Google Cloud CLI with the emulator component (`gcloud components install cloud-firestore-emulator`)
// and Java 25+ (older gcloud releases accept 21; on PATH, or JAVA_HOME). Extra arguments go to vitest.
import { spawnSync } from 'node:child_process';
import { isWindows, startEmulator } from './emulator.mjs';

// An emulator already running (FIRESTORE_EMULATOR_HOST set) is used as it is.
const given = process.env.FIRESTORE_EMULATOR_HOST;
const emulator = given ? { host: given, env: process.env, stop: () => {} } : await startEmulator('The store tests');
const vitest = spawnSync('pnpm', ['exec', 'vitest', 'run', ...process.argv.slice(2)], {
  env: { ...emulator.env, FIRESTORE_EMULATOR_HOST: emulator.host },
  stdio: 'inherit',
  shell: isWindows,
});
emulator.stop();
process.exit(vitest.status ?? 1);
