/* eslint-disable no-console -- a command-line script: it prints counts only */
// The result column is "Primary result" (clinical tables) or "Main result" (other questions).
// For each row of a report's "Key studies" table: what the "Primary result" cell cites. The rule, fixed before any count:
//   own          a cited source is the row's trial itself: its registry record (a trial card whose NCT id is one the row
//                links to, or whose acronym is the row's study name), or a paper whose title names the study
//   trial_linked a cited paper states the row's trial registration (trialNctId), without naming the study in its title
//   secondary    the cell cites only other sources (reviews, other trials' papers, web pages)
//   nothing      the cell cites nothing, or says the result is not in the sources
// Also counted: rows whose cell cites a secondary source or nothing although the trial's own record or paper is among the report's sources.
// The row's trial is identified by its first cell (the study name, parentheses dropped) and the NCT ids of the
// registry links anywhere in the row. Counts only: no report text is written.
//   node --conditions=source src/writer/key-study-cells.ts --dir <for-evals dir> [--dir <another> ...] --out <file.json>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Src = { title?: string; card: { kind: string; nctId?: string; acronym?: string }; trialNctId?: string; passages: { id: string }[] };
export type CellKind = 'own' | 'trial_linked' | 'secondary' | 'nothing';

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** The name as a whole word or phrase in the text, case and punctuation ignored. */
export const names = (text: string, name: string) => { const n = words(name); return n.length > 1 && ` ${words(text)} `.includes(` ${n} `); };

export function keyStudyRows(markdown: string): string[][] {
  const at = markdown.search(/^## Key studies\s*$/m);
  if (at < 0) return [];
  const rows: string[][] = [];
  for (const line of markdown.slice(at).split('\n').slice(1)) {
    if (line.startsWith('## ')) break;
    if (!line.startsWith('|') || /^\|\s*-/.test(line)) continue;
    rows.push(line.split('|').slice(1, -1).map((c) => c.trim()));
  }
  return rows.slice(1); // the header row
}

const rowNcts = (row: string[]) => new Set([...row.join(' ').matchAll(/clinicaltrials\.gov\/study\/(NCT\d{8})/gi)].map((m) => m[1]!.toUpperCase()));
/** Whether a source is the row's trial itself: its registry record, or a paper whose title names the study. */
export function ownOf(row: string[]) {
  const name = (row[0] ?? '').replace(/\(.*?\)/g, '').replace(/[*†‡]/g, '').trim();
  const ncts = rowNcts(row);
  return (s: Src) => Boolean((s.card.kind === 'trial' && ((s.card.nctId && ncts.has(s.card.nctId.toUpperCase())) || (s.card.acronym && names(s.card.acronym, name))))
    || (s.card.kind !== 'trial' && !!s.title && names(s.title, name)));
}

export function classify(row: string[], primaryCol: number, byPassage: Map<string, Src>): CellKind {
  const cell = row[primaryCol] ?? '';
  const cited = [...cell.matchAll(/\[(P\d+)\]/g)].map((m) => byPassage.get(m[1]!)).filter((s): s is Src => !!s);
  if (!cited.length || /not reported in the sources/i.test(cell)) return 'nothing';
  const own = ownOf(row);
  if (cited.some(own)) return 'own';
  const ncts = rowNcts(row);
  if (cited.some((s) => s.trialNctId && ncts.has(s.trialNctId.toUpperCase()))) return 'trial_linked';
  return 'secondary';
}

export function countDir(dir: string) {
  const perQuestion: Record<string, Record<CellKind, number> & { trialRows: Record<CellKind, number>; ownInEvidenceNotCited: number }> = {};
  // Two layouts: <dir>/<Qid>-A-r1.json (a comparison's for-evals folder) or <dir>/<Qid>-A-r1-<label>/result.json (a replay).
  const entries = readdirSync(dir).sort().flatMap((f) => f.endsWith('.json') ? [{ key: f.replace(/\.json$/, ''), file: join(dir, f) }]
    : existsSync(join(dir, f, 'result.json')) ? [{ key: f.replace(/^(Q\d+-A-r\d+).*$/, '$1'), file: join(dir, f, 'result.json') }] : []);
  for (const { key, file } of entries) {
    const e = JSON.parse(readFileSync(file, 'utf8')) as { result?: unknown };
    const r = (e.result ?? e) as { report: { markdown: string }; sources: Src[] };
    const rows = keyStudyRows(r.report.markdown);
    const byPassage = new Map(r.sources.flatMap((s) => s.passages.map((p) => [p.id, s] as const)));
    const header = r.report.markdown.slice(r.report.markdown.search(/^## Key studies\s*$/m)).split('\n').find((l) => l.startsWith('|')) ?? '';
    const col = header.split('|').slice(1, -1).findIndex((c) => /^\s*(primary|main) result\s*$/i.test(c));
    const counts = { own: 0, trial_linked: 0, secondary: 0, nothing: 0, trialRows: { own: 0, trial_linked: 0, secondary: 0, nothing: 0 }, ownInEvidenceNotCited: 0 };
    // A trial row links a registry record somewhere in the row: the only rows where "the trial's own paper or record" applies.
    if (col >= 0) for (const row of rows) { const k = classify(row, col, byPassage); counts[k]++; if ((k === 'secondary' || k === 'nothing') && r.sources.some(ownOf(row))) counts.ownInEvidenceNotCited++; if (/clinicaltrials\.gov\/study\/NCT\d{8}/i.test(row.join(' '))) counts.trialRows[k]++; }
    perQuestion[key] = counts;
  }
  const total: Record<CellKind, number> = { own: 0, trial_linked: 0, secondary: 0, nothing: 0 }, trials: Record<CellKind, number> = { ...total };
  for (const c of Object.values(perQuestion)) for (const k of Object.keys(total) as CellKind[]) { total[k] += c[k]; trials[k] += c.trialRows[k]; }
  const n = (x: Record<CellKind, number>) => Object.values(x).reduce((a, b) => a + b, 0);
  const ownInEvidenceNotCited = Object.values(perQuestion).reduce((a, c) => a + c.ownInEvidenceNotCited, 0);
  return { rows: n(total), total, trialRows: n(trials), trials, ownInEvidenceNotCited, perQuestion };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dirs = process.argv.flatMap((a, i) => (process.argv[i - 1] === '--dir' ? [a] : []));
  const i = process.argv.indexOf('--out'), out = i > 0 ? process.argv[i + 1] : undefined;
  if (!dirs.length || !out) throw new Error('usage: --dir <for-evals dir> [--dir ...] --out <file.json>');
  const result = Object.fromEntries(dirs.map((d) => [basename(d) === 'for-evals' || basename(d) === 'new' || basename(d) === 'old' ? basename(join(d, '..', '..')) + '/' + basename(d) : basename(d), countDir(d)]));
  writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
  for (const [k, v] of Object.entries(result)) console.log(`${k}: ${v.rows} rows; own ${v.total.own}, trial-linked ${v.total.trial_linked}, secondary ${v.total.secondary}, nothing ${v.total.nothing}; trial rows ${v.trialRows}: own ${v.trials.own}, trial-linked ${v.trials.trial_linked}, secondary ${v.trials.secondary}, nothing ${v.trials.nothing}; rows not citing the trial's own source though it was in the evidence: ${v.ownInEvidenceNotCited}`);
}
