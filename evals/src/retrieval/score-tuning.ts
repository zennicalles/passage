/* eslint-disable no-console -- a command-line script: its printed table is the point */
// Scores the research package's retrieval-only experiment runs against key records named independently, without seeing the pipeline's output
// (questions/tuning-records.json, committed before any of those runs existed). One scorer for every arm.
//   node src/retrieval/score-tuning.ts <runs dir> [--out <file.json>]
// A run folder is named <time>-<Qn>-<arm>-r<repeat> and holds retrieval.json ({sources}).
// A record is found when a source IS it (identity match on DOI, PMID, NCT, or PubChem CID in the URL).
// Misses whose title closely matches a source's title are listed as possible false misses for a hand check.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Source } from '@research-service/shared';
import { identityOf, isStudy } from './identity.ts';
import { resultsOfSource } from './score.ts';

type KeyRecord = { kind: 'doi' | 'nct' | 'pubchem_cid'; id: string; title: string; pmid?: string };
type TuningQuestion = { id: string; records: KeyRecord[] };
type RunSource = { title?: string; url?: string; links?: { url: string }[]; card?: Record<string, unknown>; doi?: string; valyuId?: string };

const CID_IN_URL = /pubchem\.ncbi\.nlm\.nih\.gov\/compound\/(\d+)/i;
const words = (t: string) => new Set(t.toLowerCase().replace(/\(.*?\)\s*$/, '').match(/[a-z0-9]{4,}/g) ?? []);

/** Whether one of the sources is the record. */
export function recordFound(rec: KeyRecord, sources: RunSource[]): boolean {
  if (rec.kind === 'pubchem_cid') {
    return sources.some((s) => [s.url, ...(s.links ?? []).map((l) => l.url)].some((u) => CID_IN_URL.exec(u ?? '')?.[1] === rec.id));
  }
  const expected = rec.kind === 'nct' ? { nct: rec.id } : { doi: rec.id, ...(rec.pmid ? { pmid: rec.pmid } : {}) };
  const normalised = sources.map((s) => ({ links: [], card: {}, ...s }) as unknown as Source);
  return normalised.some((s) => resultsOfSource(s).some((r) => isStudy(identityOf(r), expected)));
}

/** A source whose title shares most of the record's title words: the same study under another ID, perhaps. */
export function lookalike(rec: KeyRecord, sources: RunSource[]): string | null {
  const want = words(rec.title);
  if (want.size < 3) return null;
  for (const s of sources) {
    const have = words(s.title ?? '');
    const shared = [...want].filter((w) => have.has(w)).length;
    if (shared / want.size >= 0.7) return `${s.title ?? ''} <${s.url ?? ''}>`.slice(0, 220);
  }
  return null;
}

const FOLDER = /-(Q\d+)-([a-z0-9_]+)-r(\d+)$/i;

export function scoreRuns(runsDir: string, questions: TuningQuestion[]) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const rows: { folder: string; question: string; arm: string; repeat: number; found: string[]; missed: string[]; lookalikes: string[] }[] = [];
  for (const folder of readdirSync(runsDir).sort()) {
    const m = FOLDER.exec(folder);
    const q = m && byId.get(m[1]!);
    const file = join(runsDir, folder, 'retrieval.json');
    if (!m || !q || !existsSync(file)) continue;
    const sources = (JSON.parse(readFileSync(file, 'utf8')) as { sources?: RunSource[] }).sources ?? [];
    const found: string[] = [], missed: string[] = [], lookalikes: string[] = [];
    for (const rec of q.records) {
      if (recordFound(rec, sources)) found.push(rec.id);
      else {
        missed.push(rec.id);
        const l = lookalike(rec, sources);
        if (l) lookalikes.push(`${rec.id} ~ ${l}`);
      }
    }
    rows.push({ folder, question: q.id, arm: m[2]!, repeat: Number(m[3]), found, missed, lookalikes });
  }
  return rows;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: node src/retrieval/score-tuning.ts <runs dir> [--out file]');
  const tq = JSON.parse(readFileSync(new URL('../../questions/tuning-records.json', import.meta.url), 'utf8')) as { questions: TuningQuestion[] };
  const rows = scoreRuns(dir, tq.questions);
  const arms = [...new Set(rows.map((r) => r.arm))];
  const total = tq.questions.reduce((n, q) => n + q.records.length, 0);
  for (const arm of arms) {
    for (const rep of [...new Set(rows.filter((r) => r.arm === arm).map((r) => r.repeat))].sort()) {
      const mine = rows.filter((r) => r.arm === arm && r.repeat === rep);
      const per = tq.questions.map((q) => {
        const r = mine.find((x) => x.question === q.id);
        return `${q.id} ${r ? r.found.length : '-'}/${q.records.length}`;
      });
      console.log(`${arm} r${rep}: ${mine.reduce((n, r) => n + r.found.length, 0)}/${total} (${mine.length} questions run)  ${per.join('  ')}`);
    }
  }
  const looks = rows.flatMap((r) => r.lookalikes.map((l) => `${r.folder}: ${l}`));
  if (looks.length) console.log(`possible false misses (hand-check):\n  ${looks.join('\n  ')}`);
  const o = process.argv.indexOf('--out');
  if (o > 0) writeFileSync(process.argv[o + 1]!, JSON.stringify({ recordsCommitted: 'b8998d2', rows }, null, 1) + '\n');
}
