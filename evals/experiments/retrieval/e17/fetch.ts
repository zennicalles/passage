// E17 step 1: the trial-linked papers (PubMed link) held in E10 arm A runs of Q1, Q2, Q5, Q7, at most 3 per run in
// source order; each unique URL read once through Contents (medium length). Full texts are cached OUTSIDE the repo
// (argv[2]); nothing fetched is written under runs/.
//   node --conditions=source experiments/retrieval/e17/fetch.ts <cache dir outside the repo>
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Source } from '@research-service/shared';
// valyu-js is the providers package's dependency, not this one's.
import { Valyu } from '../../../../packages/providers/node_modules/valyu-js/dist/index.mjs';

const cacheDir = process.argv[2]!;
const runs = new URL('../e10/', import.meta.url);

function envKey(name: string): string {
  if (process.env[name]) return process.env[name];
  const env = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = env.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

export const pubmedLink = (s: Source) => s.links.find((l) => /pubmed\.ncbi\.nlm\.nih\.gov\/\d+/.test(l.url))?.url.replace(/\/?(\?.*)?$/, '');
export function papersToRead(sources: Source[]): Source[] {
  return sources.filter((s) => s.card.kind === 'paper' && s.trialNctId && pubmedLink(s)).slice(0, 3);
}

const dirs = readdirSync(runs).filter((d) => /-(Q1|Q2|Q5|Q7)-A-r\d$/.test(d) && existsSync(new URL(`${d}/result.json`, runs)));
const wanted = new Set<string>();
for (const d of dirs) {
  const sources = (JSON.parse(readFileSync(new URL(`${d}/result.json`, runs), 'utf8')) as { sources: Source[] }).sources;
  for (const s of papersToRead(sources)) wanted.add(pubmedLink(s)!);
}
mkdirSync(cacheDir, { recursive: true });
const file = (url: string) => join(cacheDir, `${url.replace(/\D+/g, '_')}.json`);
const todo = [...wanted].filter((u) => !existsSync(file(u)));
process.stdout.write(`${dirs.length} runs, ${wanted.size} unique papers, ${todo.length} to read\n`);

const valyu = new Valyu(envKey('VALYU_API_KEY'));
let paid = 0;
for (let i = 0; i < todo.length; i += 10) {
  const batch = todo.slice(i, i + 10);
  const r = (await valyu.contents(batch, { responseLength: 'medium', maxPriceDollars: 0.002 * batch.length })) as {
    success: boolean;
    error?: string | null;
    total_cost_dollars?: number;
    results?: { url: string; status: string; content?: unknown; title?: string; length?: number }[];
  };
  paid += r.total_cost_dollars ?? 0;
  if (!r.success) process.stdout.write(`batch ${i / 10}: ${r.error ?? 'failed'}\n`);
  for (const x of r.results ?? []) {
    const match = batch.find((u) => x.url.replace(/\/$/, '') === u) ?? x.url;
    writeFileSync(file(match), JSON.stringify({ url: match, status: x.status, title: x.title, length: x.length, content: typeof x.content === 'string' ? x.content : '' }));
    process.stdout.write(`${x.status} ${match} ${x.length ?? '-'}\n`);
  }
}
process.stdout.write(`Valyu paid $${paid.toFixed(5)}\n`);
