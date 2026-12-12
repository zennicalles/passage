/* eslint-disable no-console -- a command-line script */
// Judge pairs for DeepResearch's sampled sentences against the full pages it cited (fetched by fetch-pages.ts), so
// each system is judged against what its writer had: ours against the cited passages, theirs against the cited pages.
// A sentence is judged only if every page it cites was read; the others are "not judged", never unsupported.
// Pages up to PAGE_CHARS go in whole. A longer page is cut to the PAGE_CHARS most relevant to that sentence: the page
// split into ~1,000-character chunks, ranked by the sentence's numbers (weight 3) and its longer words (weight 1),
// the best kept in page order. That keeps three judge runs within the money limit; the page says so.
//   node src/outside/full-page-pairs.ts runs/deepresearch-heldout-1
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PAGE_CHARS = 12_000;
const CHUNK = 1_000;
const STOP = new Set(['which', 'there', 'their', 'about', 'after', 'before', 'these', 'those', 'while', 'where', 'would', 'could', 'should', 'other', 'than', 'with', 'from', 'that', 'this', 'were', 'have', 'been', 'into', 'over', 'also', 'more', 'most', 'such']);

export function chunks(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of text.split('\n')) {
    if (cur.length + line.length > CHUNK && cur) {
      out.push(cur);
      cur = '';
    }
    if (line.length > CHUNK) {
      for (let i = 0; i < line.length; i += CHUNK) out.push(line.slice(i, i + CHUNK));
    } else cur += (cur ? '\n' : '') + line;
  }
  if (cur) out.push(cur);
  return out;
}

/** The page whole if short; otherwise the chunks most relevant to the sentence, in page order, up to `limit`. */
export function windowFor(page: string, sentence: string, limit = PAGE_CHARS): string {
  if (page.length <= limit) return page;
  const numbers = new Set(sentence.match(/\d+(?:[.,]\d+)?/g) ?? []);
  const words = new Set((sentence.toLowerCase().match(/[a-z][a-z-]{4,}/g) ?? []).filter((w) => !STOP.has(w)));
  const cs = chunks(page).map((c, i) => {
    const low = c.toLowerCase();
    let score = 0;
    for (const n of numbers) if (c.includes(n)) score += 3;
    for (const w of words) if (low.includes(w)) score += 1;
    return { i, c, score };
  });
  const picked: typeof cs = [];
  let size = 0;
  for (const x of [...cs].sort((a, b) => b.score - a.score || a.i - b.i)) {
    if (size + x.c.length > limit) continue;
    picked.push(x);
    size += x.c.length;
  }
  return picked.sort((a, b) => a.i - b.i).map((x) => x.c).join('\n…\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const run = process.argv[2];
  if (!run) throw new Error('usage: node src/outside/full-page-pairs.ts <run folder>');
  const ids = (JSON.parse(readFileSync(join(run, 'sample-ids.json'), 'utf8')) as { ids: string[] }).ids;
  const pairs = new Map(readFileSync(join(run, '.private', 'pairs.jsonl'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l) as { id: string; sentence: string; passages: { id: string }[] }).map((p) => [p.id, p]));
  const pages = new Map((JSON.parse(readFileSync(join(run, '.private', 'pages.json'), 'utf8')) as { url: string; status: string; text: string }[])
    .filter((p) => p.status === 'success' && p.text).map((p) => [p.url, p.text]));
  const out: { id: string; sentence: string; passages: { id: string; text: string }[] }[] = [];
  const notJudged: { id: string; unread: string[] }[] = [];
  for (const id of ids) {
    const q = id.split('-')[1]!;
    const d = JSON.parse(readFileSync(join(run, '.private', `${q}.json`), 'utf8')) as { sources: { source_id: string | number; url: string }[] };
    const urlOf = new Map(d.sources.map((s) => [String(s.source_id), s.url]));
    const p = pairs.get(id)!;
    const urls = p.passages.map((x) => ({ sid: x.id, url: urlOf.get(x.id.slice(1))! }));
    const unread = urls.filter((u) => !pages.has(u.url)).map((u) => u.url);
    if (unread.length) notJudged.push({ id, unread });
    else out.push({ id, sentence: p.sentence, passages: urls.map((u) => ({ id: u.sid, text: windowFor(pages.get(u.url)!, p.sentence) })) });
  }
  writeFileSync(join(run, '.private', 'fullpage-pairs.jsonl'), out.map((x) => JSON.stringify(x)).join('\n') + '\n');
  writeFileSync(join(run, 'fullpage-not-judged.json'), JSON.stringify({ about: 'Sampled sentences citing at least one page Valyu Contents could not read: not judged, never counted as unsupported.', pageChars: PAGE_CHARS, notJudged }, null, 1) + '\n');
  console.log(`${out.length} sentences to judge, ${notJudged.length} not judged`);
}
