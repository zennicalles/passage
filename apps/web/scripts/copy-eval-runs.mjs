/* eslint-disable no-console -- a build step: its output is the point */
// Copies the clipped outputs of the evals run the site file names into public/evals-runs/<runId>/, so the
// /evals page can offer them as downloads even when the repo is private. Runs before `next build`.
// Fails the build if a real run names a folder that is missing, has no index, or is over 2 MB.
// Plain JavaScript, not TypeScript: the deploy's Node version must not decide whether the build runs.
import { cpSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const MAX_BYTES = 2 * 1024 * 1024;
const evalsDir = resolve(import.meta.dirname, '../../../evals');
const site = JSON.parse(readFileSync(join(evalsDir, 'site/evals.json'), 'utf8'));

/** @param {string} dir @returns {number} */
function sizeOf(dir) {
  return readdirSync(dir, { withFileTypes: true }).reduce((sum, e) => {
    const p = join(dir, e.name);
    return sum + (e.isDirectory() ? sizeOf(p) : statSync(p).size);
  }, 0);
}

if (!site.runsUrl) {
  console.log('copy-eval-runs: no runsUrl in evals.json, nothing to copy');
} else {
  const expected = `/evals-runs/${site.runId}/`;
  if (site.runsUrl !== expected) throw new Error(`copy-eval-runs: runsUrl should be ${expected}`);
  const from = join(evalsDir, 'runs', site.runId, 'clipped');
  if (!existsSync(join(from, 'index.json'))) {
    if (site.placeholder) console.log('copy-eval-runs: placeholder site file and no clipped run; skipping');
    else throw new Error(`copy-eval-runs: ${from} has no index.json`);
  } else {
    const bytes = sizeOf(from);
    if (bytes > MAX_BYTES) throw new Error(`copy-eval-runs: clipped run is ${bytes} bytes, over the 2 MB limit`);
    cpSync(from, resolve(import.meta.dirname, '../public/evals-runs', site.runId), { recursive: true });
    console.log(`copy-eval-runs: copied ${site.runId} (${Math.round(bytes / 1024)} KB)`);
  }
}
