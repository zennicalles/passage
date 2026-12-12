/* eslint-disable no-console -- a command-line script: its printed table is the point */
// Recounts the research package's tuning experiments from their run folders, so the figures the README quotes come
// from files by code, not from prose. Per run folder (<time>-<Q>-<arm>-r<k>/retrieval.json):
//   records:   the key records of questions/tuning-records.json found among the kept sources (score-tuning.ts's rule);
//   landmarks: Q1, Q2 and Q7's landmark studies and q41's patents, found when any of a landmark's keys appears in the
//              kept sources' JSON text (the rule of packages/research/scripts/real-run.ts and runs/e18/run.ts).
//   node --conditions=source src/retrieval/tuning-recount.ts <experiments runs dir> --out <file.json>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordFound } from './score-tuning.ts';

// Copied from packages/research/scripts/real-run.ts and runs/e18/run.ts (identical there); a test checks the copy.
export const LANDMARKS: Record<string, Record<string, string[]>> = {
  Q1: { SELECT: ['NCT03574597', 'NEJMoa2307563'] },
  Q2: { 'DAPA-HF': ['NCT03036124', 'NEJMoa1911303'], 'EMPEROR-Reduced': ['NCT03057977', 'NEJMoa2022190'], DELIVER: ['NCT03619213', 'NEJMoa2206286'], 'EMPEROR-Preserved': ['NCT03057951', 'NEJMoa2107038'] },
  Q7: { 'Cohen 2006': ['NEJMoa054013', '16554528'], FOURIER: ['NCT01764633', 'NEJMoa1615664'], 'ODYSSEY OUTCOMES': ['NCT01663402', 'NEJMoa1801174'] },
  q41: { US8278036: ['8278036'], US10898574: ['10898574'], US10933127: ['10933127'] },
};

export const EXPERIMENTS = ['e3', 'e10', 'e14', 'e15b', 'e16', 'e18', 'e19'] as const;
type KeyRecord = Parameters<typeof recordFound>[0];
export type RecountRow = { question: string; arm: string; repeat: number; found: number; total: number; foundIds: string[] };
const FOLDER = /-(Q\d+|q\d+)-([A-Za-z0-9_]+)-r(\d+)(?:rerun)?$/; // E10 B r1 Q2 was rerun into <...>-r1rerun

export function recount(dir: string, records: Map<string, KeyRecord[]>): RecountRow[] {
  const rows: RecountRow[] = [];
  for (const folder of readdirSync(dir).sort()) {
    const m = FOLDER.exec(folder);
    const file = join(dir, folder, 'retrieval.json');
    if (!m || !existsSync(file)) continue;
    const [, question, arm, rep] = m as unknown as [string, string, string, string];
    const sources = (JSON.parse(readFileSync(file, 'utf8')) as { sources?: Parameters<typeof recordFound>[1] }).sources ?? [];
    const text = JSON.stringify(sources);
    const recs = records.get(question) ?? [];
    const marks = Object.values(LANDMARKS[question] ?? {});
    if (!recs.length && !marks.length) continue;
    // A rerun (same question, arm and repeat, later time) replaces the earlier folder: folders sort by time.
    const at = rows.findIndex((r) => r.question === question && r.arm === arm && r.repeat === Number(rep));
    if (at >= 0) rows.splice(at, 1);
    const foundIds = [
      ...recs.filter((r) => recordFound(r, sources)).map((r) => r.id),
      ...Object.entries(LANDMARKS[question] ?? {}).filter(([, keys]) => keys.some((k) => text.includes(k))).map(([name]) => name),
    ];
    rows.push({ question, arm, repeat: Number(rep), found: foundIds.length, total: recs.length + marks.length, foundIds });
  }
  return rows;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2];
  const outAt = process.argv.indexOf('--out');
  if (!dir || outAt < 0) throw new Error('usage: tuning-recount.ts <experiments runs dir> --out <file.json>');
  const tq = JSON.parse(readFileSync(new URL('../../questions/tuning-records.json', import.meta.url), 'utf8')) as { questions: { id: string; records: KeyRecord[] }[] };
  const records = new Map(tq.questions.map((q) => [q.id, q.records]));
  const out: Record<string, RecountRow[]> = {};
  for (const e of EXPERIMENTS) {
    out[e] = recount(join(dir, e), records);
    const arms = [...new Set(out[e].map((r) => `${r.arm} r${r.repeat}`))].sort();
    console.log(`${e}: ` + arms.map((a) => {
      const rs = out[e]!.filter((r) => `${r.arm} r${r.repeat}` === a);
      return `${a} ${rs.reduce((n, r) => n + r.found, 0)}/${rs.reduce((n, r) => n + r.total, 0)} (${rs.length} q)`;
    }).join(' | '));
  }
  writeFileSync(process.argv[outAt + 1]!, JSON.stringify(out, null, 1) + '\n');
}
