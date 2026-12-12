/* eslint-disable no-console -- a command-line script: it prints counts only */
// Code counts for the writer's W7 change (which studies earn a key-studies row; plain labels outside drug trials),
// arm A (the writer before) against B2 (the change), on the same saved evidence. Counts only, no report text.
//   node --conditions=source src/writer/w7-counts.ts --evidence <tuning evidence dir> --arm A=<dir> --arm B2=<dir>[::<folder suffix>] [--only Q1,Q2] --out <file.json>
// Per arm, over the questions it has:
//   namedFound / namedCited  named studies the retrieval found (the evidence's own list), and of those, the ones a
//                            sentence of the report cites a source of (matched by url between evidence and report)
//   flags                    the report checker's numbers-not-found flags, stored on the report
//   reAsked                  reports whose writer was called more than once (model-calls.json)
//   emptyCells               key-studies cells that are blank or say "not reported in the sources", on the questions
//                            outside drug trials (NON_TRIAL)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keyStudyRows } from './key-study-cells.ts';

export const NON_TRIAL = ['Q3', 'Q4', 'Q8', 'Q9', 'Q10', 'Q12', 'Q13'];
type Src = { id: string; url: string; passages: { id: string }[] };
type Result = { sources: Src[]; sentences: { passageIds: string[] }[]; report: { markdown: string; numbersNotFound: { foundIn?: unknown; name?: unknown }[] } };
type Named = { name: string; status: string; sourceIds?: string[] };

export function count(evidenceDir: string, spec: string, only?: string[]) {
  // <dir>, or <dir>::<suffix> when one folder holds several arms' runs (<Q>-A-r1-<label><suffix>).
  const [dir, suffix = ''] = spec.split('::') as [string, string?];
  const per: Record<string, { namedFound: number; namedCited: number; flags: number; flagsNeither: number; flagsFoundIn: number; flagsName: number; reAsked: boolean; emptyCells: number | null }> = {};
  for (const d of readdirSync(dir).filter((x) => /^Q\d+-A-r1/.test(x) && x.endsWith(suffix) && existsSync(join(dir, x, 'result.json')) && (!only || only.includes(x.split('-')[0]!))).sort()) {
    const q = d.split('-')[0]!;
    const r = JSON.parse(readFileSync(join(dir, d, 'result.json'), 'utf8')) as Result;
    const evFile = readdirSync(evidenceDir).find((x) => x.endsWith(`-${q}-A-r1`));
    const ev = evFile ? (JSON.parse(readFileSync(join(evidenceDir, evFile, 'result.json'), 'utf8')) as { sources: Src[]; namedStudies?: Named[] }) : { sources: [], namedStudies: [] };
    const cited = new Set(r.sentences.flatMap((s) => s.passageIds));
    const citedUrls = new Set(r.sources.filter((s) => s.passages.some((p) => cited.has(p.id))).map((s) => s.url));
    const urlOf = new Map(ev.sources.map((s) => [s.id, s.url]));
    const found = (ev.namedStudies ?? []).filter((n) => n.status.startsWith('found'));
    const calls = existsSync(join(dir, d, 'model-calls.json')) ? (JSON.parse(readFileSync(join(dir, d, 'model-calls.json'), 'utf8')) as unknown[]).length : 1;
    const rows = keyStudyRows(r.report.markdown);
    per[q] = {
      namedFound: found.length,
      namedCited: found.filter((n) => (n.sourceIds ?? []).some((id) => citedUrls.has(urlOf.get(id) ?? ''))).length,
      flags: r.report.numbersNotFound.length,
      flagsName: r.report.numbersNotFound.filter((f) => f.name !== undefined).length,
      flagsFoundIn: r.report.numbersNotFound.filter((f) => f.name === undefined && f.foundIn !== undefined).length,
      flagsNeither: r.report.numbersNotFound.filter((f) => f.name === undefined && f.foundIn === undefined).length,
      reAsked: calls > 1,
      emptyCells: NON_TRIAL.includes(q) ? rows.reduce((n, row) => n + row.slice(1).filter((c) => !c.trim() || /^[—–-]$/.test(c.trim()) || /not reported in the sources/i.test(c)).length, 0) : null,
    };
  }
  const v = Object.values(per);
  const sum = (k: 'namedFound' | 'namedCited' | 'flags' | 'flagsNeither' | 'flagsFoundIn' | 'flagsName') => v.reduce((n, x) => n + x[k], 0);
  return { reports: v.length, namedFound: sum('namedFound'), namedCited: sum('namedCited'), flags: sum('flags'), flagsNeither: sum('flagsNeither'), flagsFoundIn: sum('flagsFoundIn'), flagsName: sum('flagsName'), reAsked: v.filter((x) => x.reAsked).length,
    emptyCellsNonTrial: v.reduce((n, x) => n + (x.emptyCells ?? 0), 0), perQuestion: per };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const arms = process.argv.flatMap((a, i) => (process.argv[i - 1] === '--arm' ? [[a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] as [string, string]] : []));
  const only = flag('--only')?.split(',');
  const evidence = flag('--evidence'), out = flag('--out');
  if (!evidence || !out || !arms.length) throw new Error('--evidence <dir> --arm A=<dir> ... --out <file>');
  const result = Object.fromEntries(arms.map(([a, d]) => [a, count(evidence, d, only)]));
  writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
  for (const [a, c] of Object.entries(result)) console.log(a, JSON.stringify({ ...c, perQuestion: undefined }));
}
