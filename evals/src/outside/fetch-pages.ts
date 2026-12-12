/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Fetches the full pages DeepResearch cited in the sampled sentences, through Valyu's Contents API (no scraping of
// our own), so its sentences can be judged against what its writer had, as ours are judged against our passages.
//   node --env-file=<.env> src/outside/fetch-pages.ts runs/deepresearch-heldout-1 [--retry-failed]
// --retry-failed asks again, one URL a request (a single bad URL makes Valyu refuse a whole batch with 400), for every
// page not read the first time, keeping the pages already read.
// Price: 0.2 credits a successfully extracted URL ($0.00125); failed or blocked URLs are free (docs.valyu.ai, 12 Dec).
// A hard cap of $1 is sent with every request. Pages go to <run>/.private/pages.json (git-ignored); <run>/pages.json
// keeps only url, status and length. Pages Valyu cannot read are reported and their sentences are "not judged".
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://api.valyu.ai/v1/contents';
const CAP_USD = 1;
const LEDGER = fileURLToPath(new URL('../../runs/valyu-spend.jsonl', import.meta.url));

type Result = { url: string; status?: string; content?: unknown; length?: number; title?: string; error?: string; final_url?: string };

export function citedUrls(run: string): string[] {
  const ids = (JSON.parse(readFileSync(join(run, 'sample-ids.json'), 'utf8')) as { ids: string[] }).ids;
  const pairs = new Map(readFileSync(join(run, '.private', 'pairs.jsonl'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l) as { id: string; passages: { id: string }[] }).map((p) => [p.id, p]));
  const urls = new Set<string>();
  for (const id of ids) {
    const q = id.split('-')[1]!;
    const d = JSON.parse(readFileSync(join(run, '.private', `${q}.json`), 'utf8')) as { sources: { source_id: string | number; url: string }[] };
    const byId = new Map(d.sources.map((s) => [String(s.source_id), s.url]));
    for (const p of pairs.get(id)!.passages) urls.add(byId.get(p.id.slice(1))!);
  }
  return [...urls].sort();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const run = process.argv[2];
  if (!run) throw new Error('usage: node src/outside/fetch-pages.ts <run folder>');
  const key = process.env.VALYU_API_KEY;
  if (!key) throw new Error('VALYU_API_KEY is not set (pass --env-file)');
  const retry = process.argv.includes('--retry-failed');
  const previous = retry ? (JSON.parse(readFileSync(join(run, '.private', 'pages.json'), 'utf8')) as { url: string; status?: string; title?: string; text: string }[]) : [];
  const done = new Map(previous.filter((p) => p.status === 'success' && p.text.length > 0).map((p) => [p.url, p]));
  const urls = citedUrls(run).filter((u) => !done.has(u));
  const step = retry ? 1 : 10;
  console.log(`${urls.length} pages, at most $${(urls.length * 0.00125).toFixed(3)}`);
  const results: Result[] = [];
  let spent = 0;
  for (let i = 0; i < urls.length; i += step) {
    const batch = urls.slice(i, i + step);
    const started = Date.now();
    const res = await fetch(API, {
      method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ urls: batch, response_length: 'large', max_price_dollars: Math.max(0.01, CAP_USD - spent) }),
      signal: AbortSignal.timeout(180_000),
    });
    const body = (await res.json().catch(() => ({}))) as { results?: Result[]; total_cost_dollars?: number; tx_id?: string; error?: unknown };
    const cost = typeof body.total_cost_dollars === 'number' ? body.total_cost_dollars : 0;
    spent += cost;
    appendFileSync(LEDGER, JSON.stringify({ at: new Date().toISOString(), script: 'fetch-pages', label: `contents ${retry ? 'retry ' : ''}${i / step + 1}`, http: res.status, txId: body.tx_id ?? null, costUsd: cost, ms: Date.now() - started }) + '\n');
    const got = new Map((body.results ?? []).map((r) => [r.url, r]));
    for (const u of batch) results.push(got.get(u) ?? { url: u, status: 'failed', error: `http ${res.status}${body.error ? `: ${String(body.error).slice(0, 100)}` : ''}` });
    if (spent >= CAP_USD) throw new Error('Contents cap reached');
  }
  const text = (r: Result) => (typeof r.content === 'string' ? r.content : r.content ? JSON.stringify(r.content) : '');
  for (const p of done.values()) results.push({ url: p.url, status: p.status, content: p.text, ...(p.title ? { title: p.title } : {}) });
  results.sort((a, b) => a.url.localeCompare(b.url));
  writeFileSync(join(run, '.private', 'pages.json'), JSON.stringify(results.map((r) => ({ url: r.url, status: r.status, title: r.title, text: text(r) })), null, 1) + '\n');
  writeFileSync(join(run, 'pages.json'), JSON.stringify({
    fetchedAt: new Date().toISOString(), via: 'Valyu Contents API', costUsd: spent + (retry ? (JSON.parse(readFileSync(join(run, 'pages.json'), 'utf8')) as { costUsd: number }).costUsd : 0),
    pages: results.map((r) => ({ url: r.url, status: r.status ?? 'unknown', chars: text(r).length, ...(r.error ? { error: String(r.error).slice(0, 120) } : {}) })),
  }, null, 1) + '\n');
  const ok = results.filter((r) => r.status === 'success' && text(r).length > 0).length;
  console.log(`${ok}/${results.length} pages read, $${spent.toFixed(4)}`);
}
