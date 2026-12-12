/* eslint-disable no-console -- a command-line script: it prints counts only */
// Re-runs the shipped report checker's number check on saved reports, with no model call: a report written before a
// checker change gets the flags the current checker gives it. The key-studies table's row labels ("SURMOUNT-1, ")
// are rebuilt from the cell sentences, as layOut writes them. Proof it matches: `--verify <dir>` reruns it on reports
// written after the change and counts any difference from their stored flags.
//   node --conditions=source src/writer/recheck-flags.ts --reports <dir> --out <file.json>
//   node --conditions=source src/writer/recheck-flags.ts --verify <dir with <Qid>-A-r1-<label>/result.json>
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSentences, type NumberNotFound } from '@research-service/research';
import type { PipelineResult, Source } from '@research-service/shared';

type Saved = PipelineResult & { headings?: string[] };
const DATED_WEB = /(^|\.)pubmed\.ncbi\.nlm\.nih\.gov$/i;

/** Each source's year as the checker reads it (the research package's sourceYears, which it does not export). */
function years(sources: Source[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of sources) {
    const card = s.card as { kind: string; domain?: string; pageDate?: string };
    const date = card.kind === 'web' ? (DATED_WEB.test(card.domain ?? '') ? (card.pageDate ?? s.publicationDate) : undefined) : s.publicationDate;
    const y = /^(\d{4})/.exec(date ?? '')?.[1];
    if (y) out.set(s.id, y);
  }
  return out;
}

export function recheck(result: Saved, question: string | undefined): NumberNotFound[] {
  const tableSection = result.headings?.findIndex((h) => /^key studies$/i.test(h.trim()));
  const labels = new Map<number, string>();
  if (tableSection !== undefined && tableSection >= 0) {
    result.sentences.forEach((s, i) => {
      const m = s.section === tableSection ? /^(.+?), [A-Z][^:]{0,40}: /.exec(s.text) : null;
      if (m) labels.set(i, `${m[1]}, `);
    });
  }
  const sentences = result.sentences.map((s) => ({ ...s, text: s.text }));
  return checkSentences(sentences as never, result.sources.flatMap((s) => s.passages), years(result.sources), {
    ...(question ? { question } : {}),
    titles: new Map(result.sources.map((s) => [s.id, s.title])),
    labels,
  }).numbersNotFound;
}

const key = (f: NumberNotFound) => `${f.sentenceIndex}|${f.number}|${f.foundIn ?? ''}|${f.name ?? ''}`;
const kinds = (fs: NumberNotFound[]) => ({ flags: fs.length, sentences: new Set(fs.map((f) => f.sentenceIndex)).size,
  foundIn: fs.filter((f) => f.foundIn !== undefined).length, name: fs.filter((f) => f.name !== undefined).length,
  neither: fs.filter((f) => f.foundIn === undefined && f.name === undefined).length });

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const verify = flag('--verify');
  if (verify) {
    let same = 0, differ = 0;
    for (const d of readdirSync(verify).filter((x) => existsSync(join(verify, x, 'result.json'))).sort()) {
      const r = JSON.parse(readFileSync(join(verify, d, 'result.json'), 'utf8')) as Saved & { question?: string };
      const run = existsSync(join(verify, d, 'run.json')) ? (JSON.parse(readFileSync(join(verify, d, 'run.json'), 'utf8')) as { question?: string }) : {};
      const a = new Set(r.report.numbersNotFound.map(key)), b = new Set(recheck(r, run.question ?? r.question).map(key));
      const ok = a.size === b.size && [...a].every((k) => b.has(k));
      if (ok) same++; else differ++;
      console.log(`${d}: stored ${a.size}, recheck ${b.size}${ok ? '' : '  DIFFERENT'}`);
    }
    console.log(`same ${same}, different ${differ}`);
  } else {
    const dir = flag('--reports'), out = flag('--out');
    if (!dir || !out) throw new Error('--reports <dir> --out <file> | --verify <dir>');
    const perQuestion: Record<string, ReturnType<typeof kinds> & { stored: number }> = {};
    for (const f of readdirSync(dir).filter((x) => /^q\d+\.json$/.test(x)).sort()) {
      const e = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { result: Saved; question?: string };
      perQuestion[f.slice(0, -5)] = { ...kinds(recheck(e.result, e.question)), stored: e.result.report.numbersNotFound.length };
    }
    const v = Object.values(perQuestion);
    const sum = (k: 'flags' | 'sentences' | 'foundIn' | 'name' | 'neither' | 'stored') => v.reduce((n, x) => n + x[k], 0);
    const total = { reports: v.length, stored: sum('stored'), flags: sum('flags'), sentencesFlagged: sum('sentences'), foundIn: sum('foundIn'), name: sum('name'), neither: sum('neither') };
    writeFileSync(out, JSON.stringify({ total, perQuestion }, null, 1) + '\n');
    console.log(JSON.stringify(total));
  }
}
