// Starts the Firestore emulator on a free port, for pnpm test:store and pnpm dev:backend. Needs the Google Cloud CLI
// with the emulator component and Java 21+; says so in plain words when either is missing.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';

export const isWindows = process.platform === 'win32';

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

export function stop(child) {
  if (child.exitCode !== null) return;
  if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(-child.pid, 'SIGTERM');
}

export async function startEmulator(purpose) {
const port = await freePort();
const host = `127.0.0.1:${port}`;
const env = { ...process.env };
// On Windows the variable is usually spelled `Path`; a copied env object is case-sensitive, so find the real key
// and write back to it, or the child would get a second PATH holding only the Java folder.
const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
const home = javaHome();
if (home) {
  env.JAVA_HOME = home;
  env[pathKey] = [join(home, 'bin'), env[pathKey]].filter(Boolean).join(isWindows ? ';' : ':');
}

const hasGcloud = spawnSync(isWindows ? 'where' : 'which', ['gcloud'], { env }).status === 0;
if (!hasGcloud) {
  process.stderr.write(
    `${purpose} need${purpose.endsWith('s') ? '' : 's'} the Firestore emulator, which comes with the Google Cloud CLI, and \`gcloud\` is not on the PATH.\n` +
      'Install the CLI (https://cloud.google.com/sdk/docs/install), then run:\n' +
      '  gcloud components install cloud-firestore-emulator\n' +
      'Java 21 or later is also needed (on the PATH, or set JAVA_HOME).\n' +
      'Or start an emulator yourself and set FIRESTORE_EMULATOR_HOST=127.0.0.1:<port> before running this.\n',
  );
  process.exit(1);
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
return { host, env, stop: () => stop(emulator) };
}

