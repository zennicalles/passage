/* eslint-disable no-console */
// Study-label check, counted on saved reports (not built into the product; see docs/experiments/writer.md, "Not shipped: a study-label
// check"). For each row of a report's key-studies table, the label is the first cell. Its distinguishing words are
// the label lower-cased, accents dropped, split on spaces and slashes after removing ( ) [ ] , ; : . ' " ’; keeping
// words of 3 or more characters that are not in GENERIC, not all digits, and not a whole word of the question.
// A word is backed when it appears (as a substring, also with hyphens removed) in the row's cited sources: every source
// one of the row's [Pnn] citations belongs to, searched whole (title, authors, citation, URL, card, all passages).
//   broad form: the row fires when any distinguishing word is not backed;
//   narrow form: the row fires when a word written Capitalised in the label (one capital then lower-case letters, a
//   place or a surname) is not backed and does appear in another held source the row does not cite.
// Reports: every result.json (a writer run) and every 20-character task JSON (a task from the API) under the folders given.
//   node evals/experiments/writer/label-check.mjs <folder> ... [--files]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const roots = args.filter((a) => !a.startsWith('--'));
const GENERIC = new Set(
  ('trial trials study studies et al original preprint preprints replication replications randomised randomized phase dose doses high low higher lower vs versus of and the in on with for to a an analysis analyses cohort group paper report experiment benchmark sample samples test tests pooled meta review systematic main extension follow up followup subgroup interim open label double blind placebo controlled clinical outcome outcomes patients adults trialists collaborative investigators network substudy sub part arm arms new first second third final long term short early late').split(' '),
);
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f === 'result.json' || /^[a-z0-9]{20}\.json$/.test(f)) files.push(p);
  }
};
for (const r of roots) walk(r);
files.sort();
const norm = (t) => t.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const questionOf = (j, f) => {
  if (j.question) return j.question;
  try {
    const calls = JSON.parse(readFileSync(join(f, '..', 'model-calls.json'), 'utf8'));
    const prompt = typeof calls[0]?.prompt === 'string' ? calls[0].prompt : JSON.stringify(calls[0]?.prompt);
    return /"question":\s*"((?:[^"\\]|\\.)*)"/.exec(prompt)?.[1] ?? '';
  } catch {
    return '';
  }
};
const whole = (s) => [s.title, (s.authors ?? []).join(' '), s.citation ?? '', s.url, s.card ? JSON.stringify(s.card) : '', ...s.passages.map((p) => p.text)].join(' ');
let reports = 0;
let rows = 0;
const broad = [];
const narrow = [];
for (const f of files) {
  let j;
  try {
    j = JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    continue;
  }
  const md = j.report?.markdown;
  if (!md || !j.sources) continue;
  const table = md.split(/\n## /).find((b) => b.startsWith('Key studies'));
  reports++;
  if (!table) continue;
  const q = norm(questionOf(j, f));
  const sourceOf = new Map(j.sources.flatMap((s) => s.passages.map((p) => [p.id, s])));
  for (const line of table.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Study |') && !l.startsWith('| ---'))) {
    const label = line.split(/(?<!\\)\|/)[1].trim();
    const ids = [...new Set([...line.matchAll(/\[(P\d+)\]/g)].map((m) => m[1]))];
    const cited = [...new Set(ids.map((i) => sourceOf.get(i)).filter(Boolean))];
    const citedText = norm(cited.map(whole).join(' '));
    const otherText = norm(j.sources.filter((s) => !cited.includes(s)).map(whole).join(' '));
    const words = [
      ...new Set(
        norm(label)
          .replace(/[()[\],;:.'"’]/g, ' ')
          .split(/[\s/]+/)
          .filter((w) => w.length >= 3 && !GENERIC.has(w) && !/^\d+$/.test(w) && !new RegExp(`\\b${w.replace(/[^a-z0-9-]/g, '')}\\b`).test(q)),
      ),
    ];
    rows++;
    const missing = words.filter((w) => !citedText.includes(w) && !citedText.includes(w.replace(/-/g, '')));
    if (!missing.length) continue;
    const where = (w) => (otherText.includes(w) ? 'in another held source' : 'in no held source');
    const at = `${f} | "${label}" | cites ${cited.map((s) => s.id).join(',')}`;
    broad.push(`${at} | not backed: ${missing.map((w) => `${w} (${where(w)})`).join(', ')}`);
    const capital = new Set([...label.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').matchAll(/\b[A-Z][a-z]+\b/g)].map((m) => m[0].toLowerCase()));
    const named = missing.filter((w) => capital.has(w) && otherText.includes(w));
    if (named.length) narrow.push(`${at} | ${named.join(', ')}`);
  }
}
console.log(`reports ${reports} (files ${files.length}), table rows ${rows}, broad form fires ${broad.length}, narrow form fires ${narrow.length}`);
console.log('\nNarrow form:');
for (const l of narrow) console.log(l);
console.log('\nBroad form:');
for (const l of broad) console.log(l);
if (args.includes('--files')) for (const f of files) console.log(`file ${f}`);
