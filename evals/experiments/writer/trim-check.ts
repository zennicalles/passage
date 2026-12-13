/* eslint-disable no-console */
// Free check for the trim change: old order (no named studies) against new, on saved evidence. No model call.
//   node --conditions=source evals/experiments/writer/trim-check.ts <evidence dir> [--w7 <runs dir>] [--task <task json>] ...
// <evidence dir> holds one folder per saved run with a result.json (the tuning evidence); --w7 adds the w7-* runs in
// <runs dir>; each --task adds one saved task (question, sources, report.namedStudies) as the API returns it.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import type { NamedStudy, Source } from '@research-service/shared';
import { writerInput } from '../../../packages/research/src/write.ts';
type Psg = Source['passages'][number];
const argv = process.argv.slice(2);
const valuesOf = (flag: string) => argv.flatMap((a, i) => (argv[i - 1] === flag ? [a] : []));
const dirOf = (d: string) => (d.endsWith('/') || d.endsWith('\\') ? d : `${d}/`);
const evidenceArg = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
if (!evidenceArg) throw new Error('usage: trim-check.ts <evidence dir> [--w7 <runs dir>] [--task <task json>] ...');
const EV = dirOf(evidenceArg);
const W7 = valuesOf('--w7').map(dirOf)[0];
const A = new URL('./runs/fresh-base/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const resultLike = (t: string) => /\d+(\.\d+)?\s*%|\bCI\b|hazard|odds|ratio|P\s*[=<]\s*\.?\d|\bvs\.?\b|\d+\s*of\s*\d+/i.test(t);
const cases: { q: string; file: string; aFile?: string }[] = [];
for (const d of readdirSync(EV)) { const q = d.replace('tuning-on-1-', '').replace('-A-r1', ''); cases.push({ q, file: EV + d + '/result.json', aFile: existsSync(`${A}${q}-A-r1-fresh-base/result.json`) ? `${A}${q}-A-r1-fresh-base/result.json` : undefined }); }
if (W7) for (const d of readdirSync(W7).filter((d) => d.startsWith('w7-'))) cases.push({ q: d.replace('w7-', '').replace('-A-r1', ''), file: W7 + d + '/result.json' });
for (const file of valuesOf('--task')) cases.push({ q: file.replace(/^.*[\\/]/, '').replace(/\.json$/, ''), file });
let totNew = 0, totNewResult = 0, totLost = 0, qsWithNewResult = 0;
for (const c of cases) {
  const r = JSON.parse(readFileSync(c.file, 'utf8'));
  const named = (r.namedStudies ?? r.report?.namedStudies ?? []) as NamedStudy[];
  const q = r.question ?? '';
  const old = new Set(writerInput(q, [], r.sources).passageIds);
  const neu = new Set(writerInput(q, [], r.sources, named).passageIds);
  const byId = new Map<string, { s: Source; p: Psg }>(); for (const s of r.sources) for (const p of s.passages) byId.set(p.id, { s, p });
  const added = [...neu].filter((id) => !old.has(id)), lost = [...old].filter((id) => !neu.has(id));
  const addedResult = added.filter((id) => resultLike(byId.get(id)!.p.text));
  let aLostAll: string[] = [];
  if (c.aFile) {
    const a = JSON.parse(readFileSync(c.aFile, 'utf8'));
    const citedSrc = new Set(a.sentences.flatMap((x: { passageIds: string[] }) => x.passageIds).map((id: string) => byId.get(id)?.s.id).filter(Boolean));
    aLostAll = [...citedSrc].filter((sid) => { const s = (r.sources as Source[]).find((x) => x.id === sid)!; return s.passages.some((p) => old.has(p.id)) && !s.passages.some((p) => neu.has(p.id)); }) as string[];
  }
  const foundSrc = new Set(named.filter((n) => /^found/.test(n.status)).flatMap((n) => n.sourceIds));
  totNew += added.length; totNewResult += addedResult.length; totLost += lost.length; if (addedResult.length) qsWithNewResult++;
  console.log(`${c.q.padEnd(4)} in prompt ${old.size}->${neu.size} | named-source passages added ${added.length} (result-like ${addedResult.length}: ${addedResult.map((id) => `${id}/${byId.get(id)!.s.id}`).join(' ')}) | other passages displaced ${lost.length} | A-cited sources losing all passages: ${aLostAll.join(',') || 'none'} | found named sources ${foundSrc.size}`);
}
console.log(`TOTAL added ${totNew}, result-like ${totNewResult} on ${qsWithNewResult} questions, displaced ${totLost}`);
