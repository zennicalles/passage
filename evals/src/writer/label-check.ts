/* eslint-disable no-console -- a command-line script: it prints counts and the narrow form's labels only */
// How often a check on study labels would fire, counted on saved reports. The check is not built into the product.
// Written from the definitions in the research package's experiments/writer/label-check.mjs, independently of its code,
// so the two counts can be compared. For each row of a report's key-studies table:
//   label     the row's first cell
//   words     the label lower-cased, accents dropped, the characters ( ) [ ] , ; : . ' " ’ removed, split on spaces and
//             "/"; kept if 3 or more characters, not in GENERIC, not all digits, and not a whole word of the question
//   backed    the word, or the word with hyphens removed, appears in the whole text of a source the row cites (every
//             source owning one of its [Pnn] passages): title, authors, citation, URL, card and every passage
//   broad     the row fires when any word is not backed
//   narrow    the row fires when a word written Capitalised in the label (one capital, then lower-case letters) is not
//             backed and appears in the whole text of a held source the row does not cite
// Reports: every result.json (a writer run) and every task JSON with a 20-character name under the folders given;
// a file without report markdown or sources is not a report.
//   node --conditions=source src/writer/label-check.ts <folder> ... [--out runs/label-check/code.json]
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const GENERIC = new Set(
  ('trial trials study studies et al original preprint preprints replication replications randomised randomized phase dose doses high low higher lower vs versus of and the in on with for to a an analysis analyses cohort group paper report experiment benchmark sample samples test tests pooled meta review systematic main extension follow up followup subgroup interim open label double blind placebo controlled clinical outcome outcomes patients adults trialists collaborative investigators network substudy sub part arm arms new first second third final long term short early late').split(' '),
);

type Passage = { id: string; text: string };
export type LabelSource = { id: string; title?: string; authors?: string[]; citation?: string; url?: string; card?: unknown; passages: Passage[] };
export type LabelReport = { question: string; markdown: string; sources: LabelSource[] };

const fold = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '');
const lower = (t: string) => fold(t.toLowerCase());
const wholeText = (s: LabelSource) =>
  lower([s.title ?? '', (s.authors ?? []).join(' '), s.citation ?? '', s.url ?? '', s.card === undefined ? '' : JSON.stringify(s.card), ...s.passages.map((p) => p.text)].join(' '));

/** The rows of the "## Key studies" table, header and separator left out. */
export function keyStudyRows(markdown: string): string[] {
  const lines = markdown.split('\n');
  const start = lines.findIndex((l) => /^## Key studies\s*$/.test(l));
  if (start < 0) return [];
  const rows: string[] = [];
  for (const l of lines.slice(start + 1)) {
    if (l.startsWith('## ')) break;
    if (!l.startsWith('| ') || l.startsWith('| Study |') || l.startsWith('| ---')) continue;
    rows.push(l);
  }
  return rows;
}

/** The first cell of a table row: text up to the first "|" not escaped with a backslash. */
export const labelOf = (row: string) => row.slice(1).split(/(?<!\\)\|/)[0]!.trim();

export function wordsOf(label: string, question: string): string[] {
  const q = new Set(lower(question).split(/[^a-z0-9-]+/).filter(Boolean));
  const ws = lower(label).replace(/[()[\],;:.'"’]/g, ' ').split(/[\s/]+/);
  return [...new Set(ws.filter((w) => w.length >= 3 && !GENERIC.has(w) && !/^\d+$/.test(w) && !q.has(w.replace(/[^a-z0-9-]/g, ''))))];
}

export type RowResult = { label: string; broad: boolean; narrow: boolean };

export function checkReport(r: LabelReport): RowResult[] {
  const owner = new Map(r.sources.flatMap((s) => s.passages.map((p) => [p.id, s] as const)));
  const text = new Map(r.sources.map((s) => [s, wholeText(s)] as const));
  return keyStudyRows(r.markdown).map((row) => {
    const label = labelOf(row);
    const cited = new Set([...row.matchAll(/\[(P\d+)\]/g)].flatMap((m) => owner.get(m[1]!) ?? []));
    const citedText = [...cited].map((s) => text.get(s)!).join(' ');
    const otherText = r.sources.filter((s) => !cited.has(s)).map((s) => text.get(s)!).join(' ');
    const unbacked = wordsOf(label, r.question).filter((w) => !citedText.includes(w) && !citedText.includes(w.replace(/-/g, '')));
    const capitalised = new Set([...fold(label).matchAll(/\b[A-Z][a-z]+\b/g)].map((m) => m[0].toLowerCase()));
    return { label, broad: unbacked.length > 0, narrow: unbacked.some((w) => capitalised.has(w) && otherText.includes(w)) };
  });
}

/** A writer run's question is in its first model call's prompt; a task from the API carries it. */
function questionOf(j: { question?: string }, file: string): string {
  if (j.question) return j.question;
  try {
    const calls = JSON.parse(readFileSync(join(dirname(file), 'model-calls.json'), 'utf8')) as { prompt?: unknown }[];
    const p = typeof calls[0]?.prompt === 'string' ? calls[0].prompt : JSON.stringify(calls[0]?.prompt);
    const m = /"question":\s*"((?:[^"\\]|\\.)*)"/.exec(p);
    return m ? (JSON.parse(`"${m[1]}"`) as string) : '';
  } catch {
    return '';
  }
}

export function filesUnder(roots: string[]): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f === 'result.json' || /^[a-z0-9]{20}\.json$/.test(f)) out.push(p);
    }
  };
  roots.forEach(walk);
  return out.sort();
}

export function countLabels(roots: string[]) {
  const files = filesUnder(roots);
  let reports = 0;
  const rows: (RowResult & { file: string })[] = [];
  for (const f of files) {
    let j: { question?: string; report?: { markdown?: string }; sources?: LabelSource[] };
    try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
    if (!j.report?.markdown || !j.sources) continue;
    reports++;
    for (const r of checkReport({ question: questionOf(j, f), markdown: j.report.markdown, sources: j.sources })) rows.push({ ...r, file: f });
  }
  return { files: files.length, reports, rows };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const at = process.argv.indexOf('--out');
  const out = at > 0 ? process.argv[at + 1]! : undefined;
  const roots = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--out');
  const { files, reports, rows } = countLabels(roots);
  const code = { files, reports, rows: rows.length, broad: rows.filter((r) => r.broad).length, narrow: rows.filter((r) => r.narrow).length, narrowLabels: rows.filter((r) => r.narrow).map((r) => r.label) };
  console.log(`files ${code.files}, reports ${code.reports}, rows ${code.rows}, broad ${code.broad}, narrow ${code.narrow}`);
  for (const l of code.narrowLabels) console.log('  narrow:', l);
  if (process.argv.includes('--rows')) for (const r of rows.filter((x) => x.broad)) console.log(`broad ${r.file} | ${r.label}`);
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(code, null, 1) + '\n'); }
}
