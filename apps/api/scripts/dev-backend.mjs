// pnpm dev:backend — the whole backend on this machine: the Firestore emulator, then the api and worker in one
// process (src/local.ts) on PORT (default 8080). Needs VALYU_API_KEY, ANTHROPIC_API_KEY and API_KEYS in the
// environment, e.g. `node --env-file=.env apps/api/scripts/dev-backend.mjs`. Ctrl+C stops both.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isWindows, startEmulator } from './emulator.mjs';

const missing = ['VALYU_API_KEY', 'ANTHROPIC_API_KEY', 'API_KEYS'].filter((name) => !process.env[name]);
if (missing.length > 0) {
  process.stderr.write(
    `Set ${missing.join(', ')} first. API_KEYS names your own keys for this server, e.g. {"local":"<any 16+ characters>"};\n` +
      'requests then send "Authorization: Bearer <that key>". Put them in a .env file and run\n' +
      '  node --env-file=.env apps/api/scripts/dev-backend.mjs\n',
  );
  process.exit(1);
}

const given = process.env.FIRESTORE_EMULATOR_HOST;
const emulator = given ? { host: given, env: process.env, stop: () => {} } : await startEmulator('The local backend');
const entry = fileURLToPath(new URL('../src/local.ts', import.meta.url));
const backend = spawn(process.execPath, ['--conditions=source', '--no-warnings', entry], {
  env: { ...emulator.env, FIRESTORE_EMULATOR_HOST: emulator.host, ALLOW_SIMULATED_FAILURES: process.env.ALLOW_SIMULATED_FAILURES ?? 'true' },
  stdio: 'inherit',
});
const stopAll = () => {
  if (backend.exitCode === null) backend.kill(isWindows ? undefined : 'SIGTERM');
  emulator.stop();
};
process.once('SIGINT', stopAll);
process.once('SIGTERM', stopAll);
backend.once('exit', (code) => {
  emulator.stop();
  process.exit(code ?? 0);
});
