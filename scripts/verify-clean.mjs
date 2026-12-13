// pnpm verify:clean [commit]: checks a commit the way a reviewer meets it, on a fresh copy instead of this working
// tree, with that commit's own checks. Clones the commit to a temp folder, then runs the copy's own
// scripts/verify-clean.mjs there (its inner mode, below), so a result can only say what the checker at that commit
// checks, whichever version of this file started it. The steps: the commit-message rule for every commit it can
// reach (scripts/commit-messages.mjs), frozen install, typecheck of every package, lint,
// every test (the workspace's with the Firestore emulator, so the store, worker and API tests run too, and the
// website's under its own config, side by side), and the website's bundle check (a build with made-up secrets,
// searched for them). Prints one totals line, removes the copy and stops everything it started. Runs at below-normal
// priority, with at most 4 workers per test run. The browser tests (pnpm --filter web e2e) are not part of it.
// A commit whose own checker predates this inner mode is still checked by that checker: it runs the way it always
// did, from the copy, and its totals line is the result.
//
// VERIFY_RECORD_DIR=<dir> also writes <dir>/<full sha>.json: { commit, passed, totals, checker, finishedAt }, where
// checker is the git hash of scripts/verify-clean.mjs at that commit: the deploy scripts accept a record only when it
// is that commit's own checker's.
//
// Inner mode (set by the outer run; not for direct use): VERIFY_INNER_DIR=<checked-out copy> runs the steps in that
// copy and writes <copy>/.verify-result.json: { passed, totals }.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { constants, freemem, setPriority, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const isWindows = process.platform === 'win32';
const started = Date.now();
const innerDir = process.env.VERIFY_INNER_DIR;
const RESULT_FILE = '.verify-result.json';
const MIN_FREE_MB = 700;
// Free memory needed to start: at least 3 GB stays free for everything else on the machine. VERIFY_MIN_FREE_RAM_MB
// raises it. On a busy machine, VERIFY_MAX_WORKERS (default 4) and VERIFY_SERIAL=1 (one step at a time) lower the peak.
const MIN_FREE_RAM_MB = Number(process.env.VERIFY_MIN_FREE_RAM_MB) || 3000;
const MAX_WORKERS = String(Number(process.env.VERIFY_MAX_WORKERS) || 4);
const SERIAL = process.env.VERIFY_SERIAL === '1';
const elapsed = () => {
  const seconds = Math.round((Date.now() - started) / 1000);
  return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
};

if (innerDir) await inner(innerDir);
else await outer();

/** Clones the commit, runs the clone's own checker on it, and writes the record. */
async function outer() {
  try {
    setPriority(constants.priority.PRIORITY_BELOW_NORMAL); // inherited by every child
  } catch {
    // not allowed on this system: run at normal priority
  }
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const target = process.argv[2] ?? 'HEAD';
  const sha = spawnSync('git', ['rev-parse', '--verify', `${target}^{commit}`], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  if (!sha) {
    process.stderr.write(`verify:clean: ${target} is not a commit in this repository\n`);
    process.exit(2);
  }
  const short = sha.slice(0, 12);
  // A full run needs room for a clone, its install links, a web build and the emulator's files. On a full disk the
  // steps fail in confusing ways (git cannot write a commit, tests time out), so stop first and say why.
  const { bavail, bsize } = statfsSync(tmpdir());
  const freeMb = Math.floor((bavail * bsize) / 1e6);
  if (freeMb < MIN_FREE_MB) {
    process.stderr.write(`verify:clean: only ${freeMb} MB free in ${tmpdir()} (at least ${MIN_FREE_MB} MB needed). Free some space and run it again.\n`);
    process.exit(2);
  }
  const freeRamMb = Math.floor(freemem() / 1e6);
  if (freeRamMb < MIN_FREE_RAM_MB) {
    process.stderr.write(`verify:clean: only ${freeRamMb} MB of memory free (at least ${MIN_FREE_RAM_MB} MB needed). Close something and run it again.\n`);
    process.exit(2);
  }
  const dir = mkdtempSync(join(tmpdir(), `verify-${short}-`));
  let child;
  const cleanUp = () => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch (error) {
      process.stderr.write(`verify:clean: could not remove the copy at ${dir} (${error.code ?? error.message}); delete it by hand.\n`);
    }
  };
  process.once('SIGINT', () => {
    child?.kill();
    cleanUp();
    process.exit(130);
  });

  let passed;
  let totals;
  let checker = null;
  try {
    const clone = spawnSync('git', ['clone', '--quiet', '--no-checkout', '--shared', repo, dir], { encoding: 'utf8' });
    if (clone.status !== 0) throw new Error(`git clone failed: ${clone.stderr}`);
    if (spawnSync('git', ['-C', dir, 'checkout', '--quiet', '--detach', sha]).status !== 0) throw new Error('git checkout failed');
    checker = spawnSync('git', ['-C', dir, 'rev-parse', `${sha}:scripts/verify-clean.mjs`], { encoding: 'utf8' }).stdout.trim() || null;
    if (!checker) throw new Error('this commit has no scripts/verify-clean.mjs');
    const own = join(dir, 'scripts', 'verify-clean.mjs');
    const { VERIFY_RECORD_DIR: _record, ...inherited } = process.env;
    // Node's shared compile cache keys its entries by file path, and every copy has a new path, so each run would
    // leave thousands of entries in the user's temp folder that nothing reads again.
    const env = { ...inherited, NODE_DISABLE_COMPILE_CACHE: '1' };
    if (readFileSync(own, 'utf8').includes('VERIFY_INNER_DIR')) {
      // The commit's own checker runs the steps; its output streams through, and its result comes back in a file.
      const code = await new Promise((done) => {
        child = spawn(process.execPath, [own], { cwd: dir, env: { ...env, VERIFY_INNER_DIR: dir }, stdio: ['ignore', 'inherit', 'inherit'] });
        child.once('exit', done);
      });
      child = undefined;
      const resultPath = join(dir, RESULT_FILE);
      if (!existsSync(resultPath)) throw new Error(`the commit's checker wrote no result (exit ${code})`);
      ({ passed, totals } = JSON.parse(readFileSync(resultPath, 'utf8')));
      passed = passed === true && code === 0;
    } else {
      // An older checker has no inner mode: it runs the way it always did, from the copy (it makes its own clone of
      // the commit there), and its totals line, the last line it prints, is the result.
      let out = '';
      const code = await new Promise((done) => {
        child = spawn(process.execPath, [own, sha], { cwd: dir, env, stdio: ['ignore', 'pipe', 'inherit'] });
        child.stdout.on('data', (chunk) => (out += chunk.toString()));
        child.once('exit', done);
      });
      child = undefined;
      totals = out.trim().split(/\r?\n/).reverse().find((l) => l.startsWith('verify:clean ')) ?? null;
      if (!totals) throw new Error(`the commit's checker printed no totals line (exit ${code})`);
      passed = code === 0 && / PASS \| /.test(totals);
    }
  } catch (error) {
    passed = false;
    totals = `verify:clean ${short} FAIL | error: ${error.message} | ${elapsed()}`;
  } finally {
    cleanUp();
  }

  process.stdout.write(`${totals}\n`);
  if (process.env.VERIFY_RECORD_DIR) {
    mkdirSync(process.env.VERIFY_RECORD_DIR, { recursive: true });
    const record = { commit: sha, passed, totals, checker, finishedAt: new Date().toISOString() };
    writeFileSync(join(process.env.VERIFY_RECORD_DIR, `${sha}.json`), `${JSON.stringify(record, null, 2)}\n`);
  }
  process.exit(passed ? 0 : 1);
}

/** The steps, run by the checker of the commit checked out in dir. */
async function inner(dir) {
  const short = spawnSync('git', ['-C', dir, 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  let emulator;
  process.once('SIGTERM', () => {
    emulator?.stop();
    process.exit(143);
  });

  /** Runs a command in the copy; resolves with its exit code and the tail of its output. */
  const run = (cmd, args, env = {}) =>
    new Promise((done) => {
      const proc = spawn(cmd, args, { cwd: dir, env: { ...process.env, ...env }, shell: isWindows, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      const keep = (chunk) => (out = (out + chunk.toString()).slice(-20_000));
      proc.stdout.on('data', keep);
      proc.stderr.on('data', keep);
      proc.once('exit', (code) => done({ ok: code === 0, out }));
    });

  const parts = [];
  let passed = true;
  const fail = (part, out) => {
    passed = false;
    parts.push(`${part} FAILED`);
    process.stderr.write(`\n--- ${part} (last lines) ---\n${out.split('\n').slice(-40).join('\n')}\n`);
  };

  /** Adds one test run's counts to the totals line; a failed run also prints each failed test with its message. */
  const readTests = (name, result, report) => {
    if (!existsSync(report)) return fail(name, result.out);
    const r = JSON.parse(readFileSync(report, 'utf8'));
    const skipped = r.numPendingTests + (r.numTodoTests ?? 0);
    parts.push(`${name} ${r.numPassedTests} passed, ${r.numFailedTests} failed, ${skipped} skipped`);
    // Each failed test with the start of its message: a long stack trace can push the message out of the tail.
    const failedNames = r.testResults.flatMap((file) =>
      file.assertionResults.filter((t) => t.status === 'failed').map((t) => {
        const message = (t.failureMessages ?? []).join('\n').split('\n').filter((l) => l.trim() && !/^\s+at |^\s*❯ /.test(l)).slice(0, 4);
        return [`${relative(dir, file.name)} > ${t.fullName} (${Math.round(t.duration ?? 0)} ms)`, ...message.map((l) => `    ${l.trim()}`)].join('\n');
      }),
    );
    if (failedNames.length) process.stderr.write(`\n--- failed ${name} ---\n${failedNames.join('\n')}\n`);
    if (!result.ok) fail(name, result.out);
  };

  try {
    // Every commit this one can reach follows the commit-message rule (scripts/commit-messages.mjs).
    const rules = join(dir, 'scripts', 'commit-messages.mjs');
    if (existsSync(rules)) {
      const { checkCommits } = await import(`file://${rules.replaceAll('\\', '/')}`);
      const { count, bad } = checkCommits(dir);
      if (bad.length) {
        fail('commit messages', bad.slice(0, 20).map((c) => `${c.id.slice(0, 12)} ${c.message.split('\n')[0].slice(0, 60)}: ${c.breaches.join('; ')}`).join('\n'));
      } else parts.push(`commits ${count} ok`);
    }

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
    const step = SERIAL ? 1 : 2;
    for (let i = 0; i < packages.length; i += step) {
      const batch = await Promise.all(packages.slice(i, i + step).map(async (p) => ({ p, r: await run('pnpm', ['exec', 'tsc', '-p', `${p}/tsconfig.json`, '--noEmit']) })));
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
    // Two test runs, side by side unless VERIFY_SERIAL=1: the workspace's tests (root vitest config, with the Firestore emulator) and the
    // website's (apps/web has its own vitest config: its tests sit next to the code, not under src/).
    const report = join(dir, 'vitest-report.json');
    const webReport = join(dir, 'vitest-web-report.json');
    const vitest = (out) => ['exec', 'vitest', 'run', '--maxWorkers', MAX_WORKERS, '--reporter=dot', '--reporter=json', `--outputFile.json=${out}`];
    const workspaceTests = () =>
      run('pnpm', [...vitest(report), '--project', 'workspace'], { ...emulator.env, FIRESTORE_EMULATOR_HOST: emulator.host });
    const websiteTests = () => run('pnpm', ['--filter', 'web', ...vitest(webReport)]);
    let tests;
    let webTests;
    if (SERIAL) {
      tests = await workspaceTests();
      emulator.stop();
      emulator = undefined;
      webTests = await websiteTests();
    } else {
      [tests, webTests] = await Promise.all([workspaceTests(), websiteTests()]);
      emulator.stop();
      emulator = undefined;
    }
    readTests('tests', tests, report);
    readTests('web tests', webTests, webReport);

    // The website built with made-up secrets, then every file it can serve searched for them (needs no real secret).
    const bundle = await run('pnpm', ['--filter', 'web', 'check-bundle']);
    if (bundle.ok) parts.push('bundle ok');
    else fail('bundle', bundle.out);
  } catch (error) {
    if (error.message !== 'stop') {
      passed = false;
      parts.push(`error: ${error.message}`);
    }
  } finally {
    emulator?.stop();
  }

  const totals = `verify:clean ${short} ${passed ? 'PASS' : 'FAIL'} | ${parts.join(' | ')} | ${elapsed()}`;
  writeFileSync(join(dir, RESULT_FILE), `${JSON.stringify({ passed, totals })}\n`);
  process.exit(passed ? 0 : 1);
}
