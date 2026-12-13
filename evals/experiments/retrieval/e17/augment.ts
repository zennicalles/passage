// E17 step 2: add the trial's own paper's Abstract and Results passages to each E10 arm A run of Q1, Q2, Q5, Q7.
// Reads the full texts cached outside the repo by fetch.ts; writes runs/e17/<run>/result.json with only `sources`
// (the kept passages, never the whole text). $0: no network.
//   node --conditions=source experiments/retrieval/e17/augment.ts <cache dir>
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Source } from '@research-service/shared';
import { normalise } from '../../../../packages/research/src/text.ts';

const cacheDir = process.argv[2]!;
const runs = new URL('../e10/', import.meta.url);
const out = new URL('./', import.meta.url);

const pubmedLink = (s: Source) => s.links.find((l) => /pubmed\.ncbi\.nlm\.nih\.gov\/\d+/.test(l.url))?.url.replace(/\/?(\?.*)?$/, '');
const papersToRead = (sources: Source[]) => sources.filter((s) => s.card.kind === 'paper' && s.trialNctId && pubmedLink(s)).slice(0, 3);
const file = (url: string) => join(cacheDir, `${url.replace(/\D+/g, '_')}.json`);

const MIN = 600;
const MAX = 1000;
const PER_PAPER = 6;

/** The text under a level-2 heading (## Abstract, ## Results) up to the next level-2 heading. */
function section(text: string, name: string): string {
  const m = new RegExp(`(?:^|\\n)## ${name}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i').exec(text);
  return m?.[1] ?? '';
}

/** Paragraphs merged into chunks of about 600 to 1,000 characters; headings dropped; long paragraphs cut at sentences. */
export function chunks(body: string): string[] {
  const paras = body
    .split(/\n\s*\n/)
    .map((p) =>
      p
        .replace(/^#{1,6} .*$/gm, '')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[\[Image:[^\]]*\]\]/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[*_]{2,}/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((p) => p.length >= 40 && !/^(trial registration|clinical trial registration|registration)\b/i.test(p));
  const pieces = paras.flatMap((p) => {
    if (p.length <= MAX) return [p];
    const out: string[] = [];
    let cur = '';
    for (const s of p.split(/(?<=[.;])\s+(?=[A-Z(])/)) {
      if (cur && cur.length + s.length + 1 > MAX) {
        out.push(cur);
        cur = '';
      }
      cur = cur ? `${cur} ${s}` : s;
    }
    if (cur) out.push(cur);
    return out;
  });
  const merged: string[] = [];
  let cur = '';
  for (const p of pieces) {
    if (cur && cur.length + p.length + 1 > MAX) {
      merged.push(cur);
      cur = '';
    }
    cur = cur ? `${cur} ${p}` : p;
    if (cur.length >= MIN) {
      merged.push(cur);
      cur = '';
    }
  }
  if (cur) merged.push(cur);
  return merged;
}

const NUMBERS = /\d+(?:\.\d+)?\s?%|hazard ratio|\bHR\b|\b(?:95%\s?)?CI\b|confidence interval|\b\d[\d,]* of \d[\d,]*\b|\bP\s?[<=]\s?0?\.\d+/gi;
const score = (t: string) => (t.match(NUMBERS) ?? []).length;

const lines: string[] = [];
for (const d of readdirSync(runs).filter((x) => /-(Q1|Q2|Q5|Q7)-A-r\d$/.test(x) && existsSync(new URL(`${x}/result.json`, runs)))) {
  const sources = (JSON.parse(readFileSync(new URL(`${d}/result.json`, runs), 'utf8')) as { sources: Source[] }).sources;
  let next = Math.max(0, ...sources.flatMap((s) => s.passages.map((p) => Number(p.id.slice(1))))) + 1;
  const added: string[] = [];
  for (const s of papersToRead(sources)) {
    const url = pubmedLink(s)!;
    if (!existsSync(file(url))) continue;
    const doc = JSON.parse(readFileSync(file(url), 'utf8')) as { status: string; content: string };
    if (doc.status !== 'success' || !doc.content) continue;
    const heldWords = s.passages.map((p) => new Set(normalise(p.text).split(' ')));
    // Already held: most of the chunk's words sit in one passage the source has (abstracts come back reworded).
    const isHeld = (t: string) => {
      const w = [...new Set(normalise(t).split(' '))].filter((x) => x.length > 3);
      return heldWords.some((h) => w.filter((x) => h.has(x)).length >= 0.6 * w.length);
    };
    const candidates = [...chunks(section(doc.content, 'Abstract')), ...chunks(section(doc.content, 'Results'))]
      .map((text, pos) => ({ text, pos, n: score(text) }))
      .filter((c) => !isHeld(c.text));
    const picked = [...candidates].sort((a, b) => b.n - a.n || a.pos - b.pos).slice(0, PER_PAPER).sort((a, b) => a.pos - b.pos);
    for (const c of picked) {
      s.passages.push({ id: `P${next++}`, sourceId: s.id, order: s.passages.length, text: c.text });
    }
    added.push(`${s.id} ${s.trialNctId} +${picked.length} (${picked.reduce((n, c) => n + c.text.length, 0)} chars)`);
  }
  const dir = new URL(`${d}/`, out);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL('result.json', dir), JSON.stringify({ sources, from: `../e10/${d}/result.json`, added }));
  lines.push(`${d}: ${added.join('; ') || 'nothing added'}`);
}
process.stdout.write(lines.join('\n') + '\n');
