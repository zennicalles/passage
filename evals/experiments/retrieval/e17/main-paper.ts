// E17b: for the current-product full runs in runs/pin (Q2-on, Q7-on), read each named study's main paper in full
// through Contents (a held PubMed paper whose title matches the title call's expected title, at most 3 a task) and
// add its Abstract and Results passages to that source. Full texts are cached OUTSIDE the repo (argv[2]); only the
// kept passages are written, to runs/e17b/<run>/result.json.
//   node --conditions=source experiments/retrieval/e17/main-paper.ts <cache dir outside the repo>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Source } from '@research-service/shared';
import { sameTitle } from '../../../../packages/research/src/select.ts';
import { normalise } from '../../../../packages/research/src/text.ts';
// valyu-js is the providers package's dependency, not this one's.
import { Valyu } from '../../../../packages/providers/node_modules/valyu-js/dist/index.mjs';

const cacheDir = process.argv[2]!;
const RUNS = ['2026-12-12T02-43-17-Q2-on-r1', '2026-12-12T02-43-17-Q7-on-r1'];
const pin = new URL('../pin/', import.meta.url);
const out = new URL('../e17b/', import.meta.url);
const MIN = 600;
const MAX = 1000;
const PER_PAPER = 6;
const PER_TASK = 3;

function envKey(name: string): string {
  if (process.env[name]) return process.env[name];
  const env = readFileSync(new URL('../../../../../.env', import.meta.url), 'utf8');
  const line = env.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  if (!line) throw new Error(`${name} is not set`);
  return line.slice(name.length + 1).trim();
}

const pubmedLink = (s: Source) => s.links.find((l) => /pubmed\.ncbi\.nlm\.nih\.gov\/\d+/.test(l.url))?.url.replace(/\/?(\?.*)?$/, '');
const file = (url: string) => join(cacheDir, `${url.replace(/\D+/g, '_')}.json`);

function section(text: string, name: string): string {
  const m = new RegExp(`(?:^|\\n)## ${name}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i').exec(text);
  return m?.[1] ?? '';
}

function chunks(body: string): string[] {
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
    const parts: string[] = [];
    let cur = '';
    for (const s of p.split(/(?<=[.;])\s+(?=[A-Z(])/)) {
      if (cur && cur.length + s.length + 1 > MAX) {
        parts.push(cur);
        cur = '';
      }
      cur = cur ? `${cur} ${s}` : s;
    }
    if (cur) parts.push(cur);
    return parts;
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

mkdirSync(cacheDir, { recursive: true });
const valyu = new Valyu(envKey('VALYU_API_KEY'));
let paid = 0;
const lines: string[] = [];
for (const run of RUNS) {
  const sources = (JSON.parse(readFileSync(new URL(`${run}/result.json`, pin), 'utf8')) as { sources: Source[] }).sources;
  // The title call is the run's second model call (labelled "writer" in runs made before 12 Dec 02:50).
  const calls = JSON.parse(readFileSync(new URL(`${run}/model-calls.json`, pin), 'utf8')) as { step: number; text?: string }[];
  const titles = (JSON.parse(calls.find((c) => c.step === 1)!.text!) as { titles: { name: string; title: string }[] }).titles.filter((t) => t.title);
  const chosen: { name: string; source: Source }[] = [];
  for (const t of titles) {
    const s = sources.find((x) => x.card.kind === 'paper' && pubmedLink(x) && sameTitle(x.title, t.title) && !chosen.some((c) => c.source.id === x.id));
    if (s && chosen.length < PER_TASK) chosen.push({ name: t.name, source: s });
  }
  const todo = chosen.map((c) => pubmedLink(c.source)!).filter((u) => !existsSync(file(u)));
  if (todo.length) {
    const r = (await valyu.contents(todo, { responseLength: 'medium', maxPriceDollars: 0.002 * todo.length })) as {
      total_cost_dollars?: number;
      results?: { url: string; status: string; content?: unknown; length?: number }[];
    };
    paid += r.total_cost_dollars ?? 0;
    for (const x of r.results ?? []) {
      const u = todo.find((t) => x.url.replace(/\/$/, '') === t) ?? x.url;
      writeFileSync(file(u), JSON.stringify({ url: u, status: x.status, length: x.length, content: typeof x.content === 'string' ? x.content : '' }));
    }
  }
  let next = Math.max(0, ...sources.flatMap((s) => s.passages.map((p) => Number(p.id.slice(1))))) + 1;
  const added: string[] = [];
  for (const { name, source: s } of chosen) {
    const doc = existsSync(file(pubmedLink(s)!)) ? (JSON.parse(readFileSync(file(pubmedLink(s)!), 'utf8')) as { status: string; content: string; length?: number }) : undefined;
    if (!doc || doc.status !== 'success' || !doc.content) {
      added.push(`${name} ${s.id}: not read (${doc?.status ?? 'missing'})`);
      continue;
    }
    const heldWords = s.passages.map((p) => new Set(normalise(p.text).split(' ')));
    const isHeld = (t: string) => {
      const w = [...new Set(normalise(t).split(' '))].filter((x) => x.length > 3);
      return heldWords.some((h) => w.filter((x) => h.has(x)).length >= 0.6 * w.length);
    };
    const candidates = [...chunks(section(doc.content, 'Abstract')), ...chunks(section(doc.content, 'Results'))]
      .map((text, pos) => ({ text, pos, n: score(text) }))
      .filter((c) => !isHeld(c.text));
    const picked = [...candidates].sort((a, b) => b.n - a.n || a.pos - b.pos).slice(0, PER_PAPER).sort((a, b) => a.pos - b.pos);
    for (const c of picked) s.passages.push({ id: `P${next++}`, sourceId: s.id, order: s.passages.length, text: c.text });
    added.push(`${name} ${s.id} ${s.trialNctId ?? '-'}: full text ${doc.length ?? '-'} chars, +${picked.length} passages (${picked.reduce((n, c) => n + c.text.length, 0)} chars)`);
  }
  const dir = new URL(`${run}/`, out);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL('result.json', dir), JSON.stringify({ sources, from: `../pin/${run}/result.json`, added }));
  lines.push(`${run}: ${added.join('; ') || 'nothing chosen'}`);
}
process.stdout.write(lines.join('\n') + `\nValyu paid $${paid.toFixed(5)}\n`);
