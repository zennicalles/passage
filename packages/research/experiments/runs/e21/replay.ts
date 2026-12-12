/* eslint-disable no-console -- a command-line script: its printed lines are titles and counts */
// E21's free replay: every title-identity decision on the saved tuning runs, old comparison against new (markup read
// through, notices never the paper). Each pair is a result title from a run's searches against each named study's
// title (or its name, when the name is itself a title) in that run. Lists every decision that changes.
// Run from packages/research:  node --conditions=source experiments/runs/e21/replay.ts
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { globSync } from 'node:fs';
import { closeTitle, sameTitle } from '../../../src/select.ts';

// The comparison as it was before E21, kept here to compare against.
const oldWords = (t: string) => new Set(t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3));
const oldClose = (a: string, e: string) => {
  const x = oldWords(a), y = oldWords(e);
  if (x.size < 3 || y.size < 3) return false;
  const shared = [...y].filter((w) => x.has(w)).length;
  return shared >= 0.9 * y.size && shared >= 0.9 * x.size;
};
const oldSame = (a: string, e: string) => {
  const want = oldWords(e);
  if (want.size < 3) return false;
  const have = oldWords(a);
  return [...want].filter((w) => have.has(w)).length >= 0.7 * want.size;
};

const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const files = [
  ...globSync('evals/runs/tuning-on-1/.private/evidence/*/ledger.json', { cwd: root }),
  ...globSync('packages/research/experiments/runs/e20/Q*-*.json', { cwd: root }),
  ...globSync('packages/research/experiments/runs/w7/*/ledger.json', { cwd: root }),
];
interface Run { plan?: { studies?: { name: string; title?: string }[] }; gapCheck?: { accepted?: { name: string }[] }; responses?: Record<string, { results?: { title?: string }[] }> }
let pairs = 0;
const changed = new Map<string, string>();
for (const f of files) {
  const run = JSON.parse(readFileSync(root + f, 'utf8')) as Run;
  const expected = [
    ...(run.plan?.studies ?? []).map((s) => s.title ?? s.name),
    ...(run.gapCheck?.accepted ?? []).map((a) => a.name),
  ];
  const titles = new Set(Object.values(run.responses ?? {}).flatMap((r) => (r.results ?? []).map((x) => x.title ?? '')).filter(Boolean));
  for (const e of expected) for (const t of titles) {
    pairs++;
    const [oc, nc, os, ns] = [oldClose(t, e), closeTitle(t, e), oldSame(t, e), sameTitle(t, e)];
    if (oc !== nc || os !== ns) changed.set(`${t} || ${e}`, `close ${oc}->${nc}, same ${os}->${ns}  [${f.split('/').slice(-2).join('/')}]`);
  }
}
console.log(`${files.length} saved tuning runs, ${pairs} (result title, expected title) pairs; ${changed.size} distinct decisions change`);
for (const [k, v] of changed) console.log(`- ${v}\n    ${k}`);
