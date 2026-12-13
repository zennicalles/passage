// Starts the Firestore emulator on a free port, for pnpm test:store and pnpm dev:backend. Needs the Google Cloud CLI
// with the emulator component and Java 25+ (older gcloud releases accept 21); says so in plain words when either is missing.
import { spawn, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

export function stop(child, port) {
  if (child.exitCode === null) {
    if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGTERM');
  }
  // On Windows the launcher (cmd, gcloud, python) can exit before the Java process it started, which then has no
  // parent and survives the tree kill above. Stop the emulator on this port by its command line as well.
  if (isWindows && port) {
    const find = `Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*cloud-firestore-emulator*' -and $_.CommandLine -match '--port=${port}(\\s|$)' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', find], { stdio: 'ignore' });
  }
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
      'Java 25 or later is also needed (older gcloud releases accept 21), on the PATH or in JAVA_HOME.\n' +
      'Or start an emulator yourself and set FIRESTORE_EMULATOR_HOST=127.0.0.1:<port> before running this.\n',
  );
  process.exit(1);
}

process.stdout.write(`Starting the Firestore emulator on ${host}...\n`);
// The emulator logs every request. Its output goes to a file, never a pipe: a pipe nobody reads fills up, and the
// emulator then blocks on its next log line and stops answering. That happened while `spawnSync` ran vitest and
// held this process's event loop: tests began timing out at 30 s part-way through every full run.
const logDir = mkdtempSync(join(tmpdir(), 'firestore-emulator-'));
const logFile = join(logDir, 'emulator.log');
const logFd = openSync(logFile, 'w');
const emulator = spawn('gcloud', ['emulators', 'firestore', 'start', `--host-port=${host}`], {
  env,
  shell: isWindows,
  detached: !isWindows,
  stdio: ['ignore', logFd, logFd],
});
closeSync(logFd);
const readLog = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8') : '');
let exited = false;
emulator.once('exit', () => (exited = true));
const deadline = Date.now() + 90_000;
let ready = false;
while (!exited && Date.now() < deadline) {
  if (readLog().includes('Dev App Server is now running')) {
    ready = true;
    break;
  }
  await new Promise((r) => setTimeout(r, 250));
}
const cleanUp = () => {
  stop(emulator, port);
  try {
    rmSync(logDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // still held open on Windows: the temp folder is cleared later by the OS
  }
};

if (!ready) {
  const log = readLog();
  cleanUp();
  process.stderr.write(`The Firestore emulator did not start. Its output:\n${log}\n`);
  process.exit(1);
}
return { host, env, stop: cleanUp, logFile };
}

