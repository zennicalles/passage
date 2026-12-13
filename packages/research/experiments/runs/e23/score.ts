/* eslint-disable no-console -- a command-line script: its printed table is the point */
// Clauses 2 and 3 of `experiments/INDEX.md`, "the question read as clinical or not": key records held per run, by ID
// (the evaluation's records for Q3, Q4 and Q9, arXiv ids for Q13 and LK-99, none for Q12), summed per arm over two
// repeats; trials searches and queries ending "trial" on runs read as non-clinical; Valyu cost per run (the sum of
// its searches' costs). The before arm is the saved runs named in the rule; the after arm is `run.ts`'s output.
// Run from packages/research:
//   node --conditions=source experiments/runs/e23/score.ts <after dir> [--data <app folder holding the saved runs>]
//   [--examples <folder holding the earlier LK-99 task view azdkv4ihkuqelwzmi6n6, as q33.json>] [--out <summary.json>]
// --out writes counts, key-record IDs and costs only (no publishers' text): `e23/score-summary.json` is the committed one.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Source } from '@research-service/shared';

// The ID match, by the same rules as the evaluation's scorer (evals/src/retrieval/identity.ts) for the ID kinds these
// keys use: DOI (on the source, its card, or in a publisher URL) and arXiv number. Product-side code may not import
// evals code, so the rules are restated here; the before figures this prints match the evaluation scorer's.
const normDoi = (d: string) =>
  decodeURIComponent(d).trim().toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:/, '').replace(/[.,;)\]]+$/, '');
const DOI_IN_URL = /(?:doi\.org\/|\/doi\/(?:full\/|abs\/|pdf\/)?|\/fulltext\/|\/content\/)(10\.\d{4,9}\/[^?#\s]+?)(?:v\d+)?(?:\/full|\.full|\.pdf)?(?:$|[?#])/i;
const NATURE = /nature\.com\/articles\/((?:s\d{5}-\d{3}-\d{4,5}-[\dx]|[a-z]+\d+))(?:$|[?#/.])/i;
const ARXIV = /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i;
const PUBMED = /pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?(?:$|[?#])/i;
interface Ids { doi?: string; arxiv?: string; pmid?: string }
function idsOf(url: string, doi?: string, pmid?: string): Ids {
  const d = doi || url.match(DOI_IN_URL)?.[1] || (url.match(NATURE) ? `10.1038/${url.match(NATURE)![1]}` : undefined);
  const ids: Ids = {};
  if (d) ids.doi = normDoi(d);
  const p = pmid || url.match(PUBMED)?.[1];
  if (p) ids.pmid = String(p);
  const a = url.match(ARXIV)?.[1] ?? ids.doi?.match(/^10\.48550\/arxiv\.(\d{4}\.\d{4,5})/)?.[1];
  if (a) ids.arxiv = a;
  return ids;
}
function sourceIds(s: Source): Ids[] {
  const card = (s.card ?? {}) as Record<string, unknown>;
  return [idsOf(s.url ?? '', s.doi ?? (card.doi as string | undefined), card.pmid as string | undefined), ...(s.links ?? []).map((l) => idsOf(l.url))];
}
interface KeyRecord { kind: 'doi' | 'nct' | 'pubchem_cid'; id: string; title: string; pmid?: string }
function recordFound(rec: KeyRecord, sources: Source[]): boolean {
  if (rec.kind !== 'doi') throw new Error(`no ${rec.kind} keys expected here`);
  return sources.some((s) => sourceIds(s).some((i) => i.doi === normDoi(rec.id) || (!!rec.pmid && i.pmid === rec.pmid)));
}

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const afterDir = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !['--data', '--examples', '--out'].includes(all[i - 1] ?? ''));
if (!afterDir) throw new Error('usage: score.ts <after dir> [--data <app folder>] [--examples <folder>]');
const data = resolve(arg('--data') ?? fileURLToPath(new URL('../../../../../', import.meta.url)));
const examples = arg('--examples');

const records = new Map<string, KeyRecord[]>(
  (JSON.parse(readFileSync(join(data, 'evals/questions/tuning-records.json'), 'utf8')) as { questions: { id: string; records: KeyRecord[] }[] }).questions.map((q) => [q.id, q.records]),
);
const ARXIV_KEYS: Record<string, string[]> = { Q13: ['2211.17192', '2302.01318'], LK99: ['2307.12008', '2308.04353', '2308.06256'] };

interface Searchish { family: string; query: string; costUsd?: number; status?: string }
interface Run { arm: 'before' | 'after'; id: string; where: string; sources: Source[]; searches: Searchish[]; kind?: string }

/** Sources and searches from any saved shape: a retrieval output, a w7 result plus ledger, or a task view. */
function load(file: string): { sources: Source[]; searches: Searchish[] } {
  const j = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> & { selection?: { sources: Source[] }; sources?: Source[]; searches?: Searchish[]; progress?: { searches?: Searchish[] } };
  return { sources: j.selection?.sources ?? j.sources ?? [], searches: j.searches ?? j.progress?.searches ?? [] };
}

const runs: Run[] = [];
const before = (id: string, file: string, searchesFrom?: string) => {
  const path = join(data, file);
  if (!existsSync(path)) return console.log(`missing before run: ${file}`);
  const got = load(path);
  runs.push({ arm: 'before', id, where: file, sources: got.sources, searches: searchesFrom ? load(join(data, searchesFrom)).searches : got.searches });
};
for (const q of ['Q3', 'Q4', 'Q9']) {
  before(q, `packages/research/experiments/runs/e20/${q}-before.json`);
  before(q, `evals/runs/tuning-on-1/.private/evidence/tuning-on-1-${q}-A-r1/ledger.json`);
}
before('Q13', 'packages/research/experiments/runs/e20/Q13-before.json');
before('Q13', 'packages/research/experiments/runs/w7/w7-Q13-A-r1/ledger.json');
before('Q12', 'packages/research/experiments/runs/w7/w7-Q12-A-r1/ledger.json');
before('LK99', 'apps/web/fake-backend/examples/live/llpmcphnuchuenxo6kec.json');
if (examples && existsSync(join(examples, 'q33.json'))) {
  const got = load(join(examples, 'q33.json'));
  runs.push({ arm: 'before', id: 'LK99', where: 'azdkv4ihkuqelwzmi6n6', ...got });
} else console.log('missing before run: the earlier LK-99 task (pass --examples)');
// Q12's second before run: run.ts at the base commit, label "before".
for (const folder of existsSync(afterDir) ? readdirSync(afterDir).sort() : []) {
  const m = /^(before|after)-(Q\d+|LK99)-r\d+$/.exec(folder);
  if (!m) continue;
  const got = load(join(afterDir, folder, 'ledger.json'));
  const run = JSON.parse(readFileSync(join(afterDir, folder, 'run.json'), 'utf8')) as { questionKind?: { kind: string } };
  runs.push({ arm: m[1] as Run['arm'], id: m[2]!, where: folder, ...got, kind: run.questionKind?.kind });
}

function keysHeld(r: Run): string[] {
  if (ARXIV_KEYS[r.id]) {
    return ARXIV_KEYS[r.id]!.filter((id) => r.sources.some((s) => sourceIds(s).some((i) => i.arxiv === id)));
  }
  return (records.get(r.id) ?? []).filter((rec) => recordFound(rec, r.sources)).map((rec) => rec.id);
}

const ids = ['Q3', 'Q4', 'Q9', 'Q12', 'Q13', 'LK99'];
const keyCount = (id: string) => (ARXIV_KEYS[id] ?? records.get(id) ?? []).length;
console.log('arm    | question | run | kind | key records held | searches | trials | queries ending "trial" | Valyu $');
const sums = { before: [] as number[], after: [] as number[] };
const rows: { arm: string; question: string; run: string; kind: string | null; keyRecords: number; held: string[]; searches: number; trialsSearches: number; trialQueries: number; valyuUsd: number }[] = [];
const cost = { before: [] as number[], after: [] as number[] };
for (const id of ids) {
  for (const arm of ['before', 'after'] as const) {
    const these = runs.filter((r) => r.arm === arm && r.id === id);
    these.forEach((r, i) => {
      const held = keysHeld(r);
      const usd = r.searches.reduce((a, s) => a + (s.costUsd ?? 0), 0);
      const trials = r.searches.filter((s) => s.family === 'trials').length;
      const trialWords = r.searches.filter((s) => /\btrial( results)?$/i.test(s.query.trim())).length;
      sums[arm][i] = (sums[arm][i] ?? 0) + held.length;
      cost[arm].push(usd);
      rows.push({ arm, question: id, run: r.where.replace(/\\/g, '/'), kind: r.kind ?? null, keyRecords: keyCount(id), held, searches: r.searches.length, trialsSearches: trials, trialQueries: trialWords, valyuUsd: Number(usd.toFixed(6)) });
      console.log(`${arm.padEnd(6)} | ${id.padEnd(8)} | ${r.where.slice(-34).padEnd(34)} | ${(r.kind ?? '-').padEnd(12)} | ${held.length} of ${keyCount(id)} ${held.join(' ')} | ${r.searches.length} | ${trials} | ${trialWords} | ${usd.toFixed(4)}`);
    });
  }
}
const total = (a: number[]) => a.reduce((x, y) => x + y, 0);
const mean = (a: number[]) => (a.length ? total(a) / a.length : NaN);
console.log(`\nKey records held, summed over questions: before per repeat ${sums.before.join(', ')} (total ${total(sums.before)}); after per repeat ${sums.after.join(', ')} (total ${total(sums.after)}).`);
console.log(`Clause 2 (after total not below before total): ${total(sums.after) >= total(sums.before) ? 'PASS' : 'FAIL'}.`);
console.log(`Mean Valyu cost per run: before $${mean(cost.before).toFixed(4)} over ${cost.before.length}; after $${mean(cost.after).toFixed(4)} over ${cost.after.length}.`);
const out = arg('--out');
if (out) {
  const summary = {
    about: 'E23 clauses 2 and 3 (experiments/INDEX.md): key records held per run, by ID; searches; Valyu cost. Before: the saved runs the rule names; after: run.ts at the commit in each run.json.',
    before: { heldPerRepeat: sums.before, held: total(sums.before), runs: cost.before.length, meanValyuUsd: Number(mean(cost.before).toFixed(6)) },
    after: { heldPerRepeat: sums.after, held: total(sums.after), runs: cost.after.length, meanValyuUsd: Number(mean(cost.after).toFixed(6)) },
    clause2: total(sums.after) >= total(sums.before) ? 'pass' : 'fail',
    clause3Cost: mean(cost.after) <= mean(cost.before) ? 'pass' : 'fail',
    rows,
  };
  writeFileSync(out, JSON.stringify(summary, null, 1) + '\n');
  console.log(`wrote ${out}`);
}
