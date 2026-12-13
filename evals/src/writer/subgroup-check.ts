/* eslint-disable no-console -- a command-line script: it prints counts only */
// How often a check on subgroup figures would fire, counted on saved reports. The check is not built into the product.
// Written from the report writer's definitions, independently of its script; the patterns and stop list are part of
// the definitions and are used as given. In each report's headline and answer (the markdown before the first "## "
// heading, bold marks removed, split into sentences at . ! or ? followed by a space and a capital letter):
//   candidate  a sentence with a ratio (RATIO) and a group phrase (GROUP: its first match, with up to 60 characters after)
//   group words  the phrase's words longer than 3 letters, not in STOP
//   fires      when one of its ratios is not in its cited passages, or no group word is within WINDOW characters of any
//              place that ratio appears in them (the cited passages lower-cased, white space collapsed, joined)
// Reports: as src/writer/label-check.ts (every result.json and 20-character task JSON under the folders given).
//   node --conditions=source src/writer/subgroup-check.ts <folder> ... [--window 120] [--out runs/subgroup-check/code.json]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { filesUnder } from './label-check.ts';

export const RATIO = /\b(?:rate ratio|hazard ratio|odds ratio|risk ratio|relative risk|RR|HR|OR|aHR|aOR)\b[^0-9]{0,25}?(\d+\.\d+)/gi;
export const GROUP = /\b(?:among|in (?:those|patients|participants|people|adults|women|men|children)\b[^,;()]{0,60}?\b(?:with|without|receiving|on|who|aged|requiring|not)|those (?:with|without|receiving|on|who|requiring|not)|subgroup|receiving|requiring|on (?:invasive|oxygen|mechanical|dialysis)|aged)\b([^,;()[\]]{0,60})/i;
export const STOP = new Set('the and or with without of in on to a an at by for who were was not no any patients participants people those receiving requiring at randomisation randomization group arm'.split(' '));
export const WINDOW = 120;

type Report = { markdown: string; sources: { passages: { id: string; text: string }[] }[] };

const squash = (t: string) => t.toLowerCase().replace(/\s+/g, ' ');

/** The headline and answer: everything before the first second-level heading, without bold marks, as sentences. */
export function answerSentences(markdown: string): string[] {
  const cut = markdown.search(/\n## /);
  const head = (cut < 0 ? markdown : markdown.slice(0, cut)).replace(/\*\*/g, '');
  const out: string[] = [];
  let start = 0;
  for (const m of head.matchAll(/[.!?]\s+(?=[A-Z])/g)) {
    out.push(head.slice(start, m.index! + 1));
    start = m.index! + m[0].length;
  }
  out.push(head.slice(start));
  return out;
}

/** Every start index of needle in text. */
const placesOf = (text: string, needle: string) => {
  const at: number[] = [];
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) at.push(i);
  return at;
};

export function checkSentence(sentence: string, passages: Map<string, string>, window = WINDOW): { candidate: boolean; fires: boolean } {
  const group = GROUP.exec(sentence);
  const ratios = [...sentence.matchAll(RATIO)].map((m) => m[1]!);
  if (!group || !ratios.length) return { candidate: false, fires: false };
  const cited = [...new Set([...sentence.matchAll(/\[(P\d+)\]/g)].map((m) => m[1]!))];
  const text = squash(cited.map((id) => passages.get(id) ?? '').join(' \n '));
  const words = squash(group[0]).split(/[^a-z0-9-]+/).filter((w) => w.length > 3 && !STOP.has(w));
  const backed = (r: string) => placesOf(text, r).some((i) => {
    const near = text.slice(Math.max(0, i - window), i + window);
    return words.some((w) => near.includes(w));
  });
  return { candidate: true, fires: ratios.some((r) => !backed(r)) };
}

export function checkReport(r: Report, window = WINDOW) {
  const passages = new Map(r.sources.flatMap((s) => s.passages.map((p) => [p.id, p.text] as const)));
  return answerSentences(r.markdown).map((s) => checkSentence(s, passages, window));
}

export function countSubgroups(roots: string[], window = WINDOW) {
  let reports = 0, candidates = 0, fires = 0;
  for (const f of filesUnder(roots)) {
    let j: { report?: { markdown?: string }; sources?: Report['sources'] };
    try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
    if (!j.report?.markdown || !j.sources) continue;
    reports++;
    for (const s of checkReport({ markdown: j.report.markdown, sources: j.sources }, window)) {
      if (s.candidate) candidates++;
      if (s.fires) fires++;
    }
  }
  return { reports, candidates, fires, window };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const roots = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !['--out', '--window'].includes(all[i - 1] ?? ''));
  const code = countSubgroups(roots, Number(flag('--window') ?? WINDOW));
  console.log(`reports ${code.reports}, candidate sentences ${code.candidates}, fires ${code.fires} (window ${code.window})`);
  const out = flag('--out');
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(code, null, 1) + '\n'); }
}
