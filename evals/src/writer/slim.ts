/* eslint-disable no-console -- a command-line script: it prints counts only */
// Slim copies of the writer runs and their saved evidence: only what src/writer/w7-counts.ts reads, with no passage
// text, so its counts can be recomputed from the repository. Per report folder (Q<n>-A-r1...):
//   result.json       sources as id, url and passage ids; each sentence's cited passage ids; the report's Key studies
//                     section only; each number flag as which of name / foundIn it carries
//   model-calls.json  one empty entry per model call (the counter reads only how many)
// Per evidence folder: sources as id and url; the named studies with their status and source ids.
//   node --conditions=source src/writer/slim.ts --from <run dir> --to <dir> [--evidence]
// The committed copies are packed into one JSON file per run set by src/writer/pack.ts (runs/writer-slim/<set>.json).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Src = { id: string; url: string; passages?: { id: string }[] };
type Flag = { foundIn?: unknown; name?: unknown };
type Result = { sources: Src[]; sentences?: { passageIds: string[] }[]; report?: { markdown: string; numbersNotFound: Flag[] }; namedStudies?: { name: string; status: string; sourceIds?: string[] }[] };

/** The report's "## Key studies" section, the only part of its text the counter reads. */
export const keyStudiesSection = (md: string) => {
  const at = md.search(/^## Key studies\s*$/m);
  if (at < 0) return '';
  const rest = md.slice(at);
  const end = rest.slice(1).search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end + 1);
};

export function slimReport(r: Result) {
  return {
    sources: r.sources.map((s) => ({ id: s.id, url: s.url, passages: (s.passages ?? []).map((p) => ({ id: p.id })) })),
    sentences: (r.sentences ?? []).map((s) => ({ passageIds: s.passageIds })),
    report: {
      markdown: keyStudiesSection(r.report?.markdown ?? ''),
      numbersNotFound: (r.report?.numbersNotFound ?? []).map((f) => ({ ...(f.name !== undefined ? { name: true } : {}), ...(f.foundIn !== undefined ? { foundIn: true } : {}) })),
    },
  };
}

export function slimEvidence(r: Result) {
  return {
    sources: r.sources.map((s) => ({ id: s.id, url: s.url, passages: [] })),
    namedStudies: (r.namedStudies ?? []).map((n) => ({ name: n.name, status: n.status, ...(n.sourceIds ? { sourceIds: n.sourceIds } : {}) })),
  };
}

function walk(from: string, to: string, evidence: boolean): number {
  let n = 0;
  for (const d of readdirSync(from)) {
    const src = join(from, d);
    if (!statSync(src).isDirectory()) continue;
    if (existsSync(join(src, 'result.json'))) {
      const r = JSON.parse(readFileSync(join(src, 'result.json'), 'utf8')) as Result;
      mkdirSync(join(to, d), { recursive: true });
      writeFileSync(join(to, d, 'result.json'), `${JSON.stringify(evidence ? slimEvidence(r) : slimReport(r))}\n`);
      if (!evidence && existsSync(join(src, 'model-calls.json'))) {
        const calls = (JSON.parse(readFileSync(join(src, 'model-calls.json'), 'utf8')) as unknown[]).length;
        writeFileSync(join(to, d, 'model-calls.json'), `${JSON.stringify(Array.from({ length: calls }, () => ({})))}\n`);
      }
      n++;
    } else n += walk(src, join(to, d), evidence); // an arm kept in a subfolder (w7b2/new)
  }
  return n;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const from = flag('--from'), to = flag('--to');
  if (!from || !to) throw new Error('--from <run dir> --to <dir> [--evidence]');
  console.log(`${walk(from, to, process.argv.includes('--evidence'))} folders slimmed into ${to}`);
}
