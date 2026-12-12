/* eslint-disable no-console -- a command-line helper: its output is the point */
// One command to look at the app on this machine with no cloud and no spend:
//   pnpm --filter web preview      then open http://localhost:3000
// Starts the fake backend (with the real PCSK9 example) and the Next dev server with the design preview on.
// Ports: PORT for the site (default 3000), FAKE_PORT for the fake backend (default 8787).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
const port = process.env.FAKE_PORT ?? '8787';
const sitePort = process.env.PORT ?? '3000';
const env = {
  ...process.env,
  BACKEND_API_KEY: randomBytes(16).toString('hex'),
  BACKEND_URL: `http://127.0.0.1:${port}`,
  FAKE_PORT: port,
  EXAMPLE_TASK_IDS: process.env.EXAMPLE_TASK_IDS ?? 'sample-pcsk9,sample-partial,sample-nothing,sample-failed',
  DESIGN_PREVIEW: '1',
  // The gate fails closed, so a local run opens it on purpose. Set SITE_GATE and SITE_ACCESS_CODE to try it.
  SITE_GATE: process.env.SITE_GATE ?? 'off',
};
const run = (args: string[]) => spawn(process.execPath, args, { cwd: here, env, stdio: 'inherit' });
const fake = run(['--experimental-transform-types', '--no-warnings', '--conditions=source', 'fake-backend/server.ts']);
const next = run([fileURLToPath(import.meta.resolve('next/dist/bin/next')), 'dev', '--port', sitePort]);
console.log(`\nPreview: http://localhost:${sitePort}   example report: http://localhost:${sitePort}/t/sample-pcsk9\n`);
const stop = () => { fake.kill(); next.kill(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
fake.on('exit', stop);
next.on('exit', stop);
