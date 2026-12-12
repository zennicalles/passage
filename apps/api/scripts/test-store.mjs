// pnpm test:store — starts the Firestore emulator, runs the store tests against it, and stops it.
// Needs the Google Cloud CLI with the emulator component (`gcloud components install cloud-firestore-emulator`)
// and Java 21+ (on PATH, or JAVA_HOME). Extra arguments go to vitest.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

const isWindows = process.platform === 'win32';

function javaHome() {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  if (spawnSync(isWindows ? 'where' : 'which', ['java']).status === 0) return undefined;
  // Windows installs of Temurin do not always put java on PATH.
  const adoptium = 'C:\\Program Files\\Eclipse Adoptium';
  if (isWindows && existsSync(adoptium)) {
    const jdk = readdirSync(adoptium).filter((d) => d.startsWith('jdk-')).sort().at(-1);
    if (jdk) return join(adoptium, jdk);
  }
  return undefined;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function stop(child) {
  if (child.exitCode !== null) return;
  if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(-child.pid, 'SIGTERM');
}

const port = await freePort();
const host = `127.0.0.1:${port}`;
const env = { ...process.env };
const home = javaHome();
if (home) {
  env.JAVA_HOME = home;
  env.PATH = `${join(home, 'bin')}${isWindows ? ';' : ':'}${env.PATH}`;
}

process.stdout.write(`Starting the Firestore emulator on ${host}...\n`);
const emulator = spawn('gcloud', ['emulators', 'firestore', 'start', `--host-port=${host}`], {
  env,
  shell: isWindows,
  detached: !isWindows,
  stdio: ['ignore', 'pipe', 'pipe'],
});

let log = '';
const ready = await new Promise((resolve) => {
  const timer = setTimeout(() => resolve(false), 90_000);
  const onData = (chunk) => {
    log += chunk.toString();
    if (log.includes('Dev App Server is now running')) {
      clearTimeout(timer);
      resolve(true);
    }
  };
  emulator.stdout.on('data', onData);
  emulator.stderr.on('data', onData);
  emulator.once('exit', () => {
    clearTimeout(timer);
    resolve(false);
  });
});

if (!ready) {
  stop(emulator);
  process.stderr.write(`The Firestore emulator did not start. Its output:\n${log}\n`);
  process.exit(1);
}

const vitest = spawnSync('pnpm', ['exec', 'vitest', 'run', 'apps/api/src/store', ...process.argv.slice(2)], {
  env: { ...env, FIRESTORE_EMULATOR_HOST: host },
  stdio: 'inherit',
  shell: isWindows,
});
stop(emulator);
process.exit(vitest.status ?? 1);
