/* eslint-disable no-console -- a command-line script: its printed lines are study names, source kinds and titles */
// The free replay of `docs/experiments/retrieval.md`, "a named study's own report against a source that only names it": for
// every named study in the saved tuning runs and the published examples, its own sources under the rule before the
// title clean-up and the own-report rule against the rule now (`ownSources`), and its related sources.
// Lists every changed match, each way, and every study whose found / not found changes.
// Run from evals:  node --conditions=source experiments/retrieval/e22/clauses.ts [--examples <folder>]
// --examples: a folder of saved task views (q*.json, each GET /tasks/<id>) to add to the committed examples. The
// figures in INDEX.md also read two such views not in the repository: the dexamethasone and LK-99 tasks of the earlier
// example set (fprjqda6xiuwwwhcocob, azdkv4ihkuqelwzmi6n6).
import { commitGuard } from '../../../../scripts/commit-guard.mjs';
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NamedStudy, Source } from '@research-service/shared';
import { ownSources } from '../../../../packages/research/src/pipeline.ts';
import { arxivIdIn, isRecordOf, isTheStudy, titleNames } from '../../../../packages/research/src/select.ts';

const { label: commit } = commitGuard({ paths: ['packages/research/src', 'packages/research/scripts', 'packages/research/fixtures', 'packages/shared/src', 'packages/providers/src', 'package.json', 'pnpm-lock.yaml', 'packages/research/package.json', 'evals/experiments/retrieval/e22/clauses.ts'] });

// The saved runs are data, gitignored: read from the checkout named by DATA_ROOT (an app/ folder), else this one.
const root = process.env.DATA_ROOT ? process.env.DATA_ROOT.replace(/[\\/]*$/, '/') : fileURLToPath(new URL('../../../../', import.meta.url));
const files = [
  ...globSync('evals/runs/tuning-on-1/.private/evidence/*/ledger.json', { cwd: root }),
  ...globSync('evals/experiments/retrieval/e20/Q*-*.json', { cwd: root }),
  ...globSync('evals/experiments/retrieval/w7/*/ledger.json', { cwd: root }),
  ...globSync('apps/web/fake-backend/examples/live/*.json', { cwd: root }),
];
const at = process.argv.indexOf('--examples');
const examples = at > 0 ? process.argv[at + 1] : undefined;
if (at > 0 && !examples) throw new Error('--examples needs a folder');
const extra = examples ? globSync('q*.json', { cwd: resolve(examples) }).map((f) => resolve(examples, f)) : [];

// The rule before the title clean-up and the own-report rule (title words without markup clean-up; any source its own search returned whose title
// names the study), kept here to compare against.
const oldWords = (t: string) => new Set(t.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3));
const oldClose = (a: string, e: string) => {
  const x = oldWords(a), y = oldWords(e);
  if (x.size < 3 || y.size < 3) return false;
  const shared = [...y].filter((w) => x.has(w)).length;
  return shared >= 0.9 * y.size && shared >= 0.9 * x.size;
};
function oldOwn(sources: Source[], name: string, title: string | undefined, searchIds: string[]): Source[] {
  const ncts = new Set<string>();
  if (/^NCT\d{8}$/i.test(name.trim())) ncts.add(name.trim().toUpperCase());
  for (const s of sources) {
    if (s.card.kind === 'trial' && isRecordOf(s.card, name)) ncts.add(s.card.nctId.toUpperCase());
    else if (s.trialNctId && titleNames(s.title, name)) ncts.add(s.trialNctId);
  }
  return sources.filter(
    (s) =>
      isRecordOf(s.card, name) ||
      oldClose(s.title, title ?? name) ||
      Boolean(arxivIdIn(name) && isTheStudy(s.title, s.url, { name })) ||
      Boolean(s.trialNctId && ncts.has(s.trialNctId)) ||
      (titleNames(s.title, name) && s.foundBy.some((id) => searchIds.includes(id))),
  );
}

interface Saved { selection?: { sources: Source[] }; sources?: Source[]; namedStudies?: NamedStudy[]; report?: { namedStudies?: NamedStudy[] } }
const where = (f: string) => f.replace(/\\/g, '/').split('/').slice(-2).join('/');
const line = (s: Source) => `${s.card.kind} | ${s.title.slice(0, 110)}`;
let studies = 0, before = 0, after = 0, related = 0;
const removed: string[] = [], added: string[] = [], flips: string[] = [];
for (const f of [...files.map((x) => root + x), ...extra]) {
  const run = JSON.parse(readFileSync(f, 'utf8')) as Saved;
  const sources = run.selection?.sources ?? run.sources ?? [];
  for (const n of run.namedStudies ?? run.report?.namedStudies ?? []) {
    if (n.status === 'not_searched') continue;
    studies++;
    const o = oldOwn(sources, n.name, n.title, n.searchIds);
    const nw = ownSources(sources, n.name, n.title, n.searchIds);
    const rel = sources.filter((s) => !nw.includes(s) && titleNames(s.title, n.name) && s.foundBy.some((id) => n.searchIds.includes(id)));
    before += o.length;
    after += nw.length;
    related += rel.length;
    for (const s of o) if (!nw.includes(s)) removed.push(`${n.name} | ${line(s)}${rel.includes(s) ? '  -> related' : ''}  [${where(f)}]`);
    for (const s of nw) if (!o.includes(s)) added.push(`${n.name} | ${line(s)}  [${where(f)}]`);
    if (Boolean(o.length) !== Boolean(nw.length)) flips.push(`${n.name}: ${o.length ? 'found' : 'not found'} -> ${nw.length ? 'found' : 'not found'}${rel.length ? `, ${rel.length} related held` : ''}  [${where(f)}]`);
  }
}
console.log(`At commit ${commit}. ${files.length + extra.length} files, ${studies} searched named studies; own-source matches ${before} -> ${after}; related ${related}`);
const keepRelated = removed.filter((r) => r.includes('  -> related')).length;
console.log(`Labels that change: ${flips.length}. Sources that lose own-report standing but keep related standing: ${keepRelated}. Sources that lose both: ${removed.length - keepRelated}. Sources that gain own-report standing: ${added.length}.`);
console.log(`\nMatches removed (${removed.length}):`);
for (const r of removed) console.log(`- ${r}`);
console.log(`\nMatches added (${added.length}):`);
for (const a of added) console.log(`- ${a}`);
console.log(`\nStudies whose found / not found changes (${flips.length}):`);
for (const x of flips) console.log(`- ${x}`);
