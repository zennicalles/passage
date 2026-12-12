// pnpm verify:clean [commit]: checks a commit the way a reviewer meets it, on a fresh copy instead of this working
// tree. Clones the commit to a temp folder, then: frozen install, typecheck of every package, lint, and the whole
// repo's tests with the Firestore emulator (so the store, worker and API tests run too). Prints one totals line,
// removes the copy and stops everything it started. Runs at below-normal priority, with at most 4 test workers.
//
// VERIFY_RECORD_DIR=<dir> also writes <dir>/<full sha>.json: { commit, passed, totals, finishedAt }.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants, setPriority, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const isWindows = process.platform === 'win32';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const started = Date.now();
try {
  setPriority(constants.priority.PRIORITY_BELOW_NORMAL); // inherited by every child
} catch {
  // not allowed on this system: run at normal priority
}

const git = (...args) => spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
const target = process.argv[2] ?? 'HEAD';
const sha = git('rev-parse', '--verify', `${target}^{commit}`).stdout.trim();
if (!sha) {
  process.stderr.write(`verify:clean: ${target} is not a commit in this repository\n`);
  process.exit(2);
}
const short = sha.slice(0, 12);

const dir = mkdtempSync(join(tmpdir(), `verify-${short}-`));
let emulator;
const cleanUp = () => {
  emulator?.stop();
  emulator = undefined;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
};
process.once('SIGINT', () => {
  cleanUp();
  process.exit(130);
});

/** Runs a command in the copy; resolves with its exit code and the tail of its output. */
function run(cmd, args, env = {}) {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd: dir, env: { ...process.env, ...env }, shell: isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const keep = (chunk) => (out = (out + chunk.toString()).slice(-20_000));
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.once('exit', (code) => done({ ok: code === 0, out }));
  });
}

const parts = [];
let passed = true;
const fail = (part, out) => {
  passed = false;
  parts.push(`${part} FAILED`);
  process.stderr.write(`\n--- ${part} (last lines) ---\n${out.split('\n').slice(-40).join('\n')}\n`);
};

try {
  const clone = spawnSync('git', ['clone', '--quiet', '--no-checkout', '--shared', repo, dir], { encoding: 'utf8' });
  if (clone.status !== 0) throw new Error(`git clone failed: ${clone.stderr}`);
  if (spawnSync('git', ['-C', dir, 'checkout', '--quiet', '--detach', sha]).status !== 0) throw new Error('git checkout failed');

  const install = await run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline']);
  if (!install.ok) {
    fail('install', install.out);
    throw new Error('stop');
  }
  parts.push('install ok');

  // Typecheck every workspace package that has a tsconfig.json, two at a time.
  const packages = ['apps', 'packages']
    .flatMap((root) => (existsSync(join(dir, root)) ? spawnSync(isWindows ? 'cmd' : 'ls', isWindows ? ['/c', 'dir', '/b', root] : [root], { cwd: dir, encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean).map((p) => `${root}/${p}`) : []))
    .concat(['evals'])
    .filter((p) => existsSync(join(dir, p, 'tsconfig.json')));
  let typeOk = 0;
  for (let i = 0; i < packages.length; i += 2) {
    const batch = await Promise.all(packages.slice(i, i + 2).map(async (p) => ({ p, r: await run('pnpm', ['exec', 'tsc', '-p', `${p}/tsconfig.json`, '--noEmit']) })));
    for (const { p, r } of batch) {
      if (r.ok) typeOk++;
      else fail(`typecheck ${p}`, r.out);
    }
  }
  parts.push(`typecheck ${typeOk}/${packages.length}`);

  const lint = await run('pnpm', ['exec', 'eslint', '.']);
  if (lint.ok) parts.push('lint ok');
  else fail('lint', lint.out);

  const { startEmulator } = await import(`file://${join(dir, 'apps/api/scripts/emulator.mjs').replaceAll('\\', '/')}`);
  emulator = await startEmulator('verify:clean');
  const report = join(dir, 'vitest-report.json');
  const tests = await run('pnpm', ['exec', 'vitest', 'run', '--maxWorkers', '4', '--reporter=dot', '--reporter=json', `--outputFile.json=${report}`], {
    ...emulator.env,
    FIRESTORE_EMULATOR_HOST: emulator.host,
  });
  emulator.stop();
  emulator = undefined;
  if (existsSync(report)) {
    const r = JSON.parse(readFileSync(report, 'utf8'));
    const skipped = r.numPendingTests + (r.numTodoTests ?? 0);
    parts.push(`tests ${r.numPassedTests} passed, ${r.numFailedTests} failed, ${skipped} skipped`);
    // Each failed test with the start of its message: a long stack trace can push the message out of the tail.
    const failedNames = r.testResults.flatMap((file) =>
      file.assertionResults.filter((t) => t.status === 'failed').map((t) => {
        const message = (t.failureMessages ?? []).join('\n').split('\n').filter((l) => l.trim() && !/^\s+at |^\s*❯ /.test(l)).slice(0, 4);
        return [`${relative(dir, file.name)} > ${t.fullName} (${Math.round(t.duration ?? 0)} ms)`, ...message.map((l) => `    ${l.trim()}`)].join('\n');
      }),
    );
    if (failedNames.length) process.stderr.write(`\n--- failed tests ---\n${failedNames.join('\n')}\n`);
    if (!tests.ok) fail('tests', tests.out);
  } else {
    fail('tests', tests.out);
  }
} catch (error) {
  if (error.message !== 'stop') {
    passed = false;
    parts.push(`error: ${error.message}`);
  }
} finally {
  cleanUp();
}

const seconds = Math.round((Date.now() - started) / 1000);
const totals = `verify:clean ${short} ${passed ? 'PASS' : 'FAIL'} | ${parts.join(' | ')} | ${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
process.stdout.write(`${totals}\n`);
if (process.env.VERIFY_RECORD_DIR) {
  mkdirSync(process.env.VERIFY_RECORD_DIR, { recursive: true });
  writeFileSync(join(process.env.VERIFY_RECORD_DIR, `${sha}.json`), `${JSON.stringify({ commit: sha, passed, totals, finishedAt: new Date().toISOString() }, null, 2)}\n`);
}
process.exit(passed ? 0 : 1);
