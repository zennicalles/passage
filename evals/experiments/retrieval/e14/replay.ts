/* eslint-disable no-console -- a command-line script: its printed lines are the point */
// E14 offline: re-run select on the E12 runs' saved Valyu responses, without and with the named-study exemption.
// Writes <out>/<time>-<Qn>-named12-r<k>/retrieval.json and ...-named14-r<k>/retrieval.json for the evaluation's scorer. $0.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { selectSources } from '../../../../packages/research/src/select.ts';

const src = process.argv[2]!;
const out = process.argv[3]!;
type Rec = { id: string; query: string; family: string; includedSources?: string[]; status: string };
let rescued = 0;
for (const dir of readdirSync(src).filter((d) => /-named-r\d$/.test(d) && existsSync(join(src, d, 'retrieval.json')))) {
  const r = JSON.parse(readFileSync(join(src, dir, 'retrieval.json'), 'utf8'));
  const calls = JSON.parse(readFileSync(join(src, dir, 'valyu-calls.json'), 'utf8')) as { query: string; options: { includedSources?: string[] }; response?: { results: unknown[] } }[];
  const match = (s: Rec) => calls.find((c) => c.query === s.query && JSON.stringify(c.options.includedSources ?? []) === JSON.stringify(s.includedSources ?? []) && c.response);
  const round1 = (r.searches as Rec[]).filter((s) => s.id.startsWith('search-1-'));
  const input = round1.flatMap((s) => {
    const c = match(s);
    return c ? [{ searchId: s.id, results: c.response!.results }] : [];
  });
  const planned = r.plan.searches as { study?: string }[];
  // E12 runs predate PlannedSearch.study: named searches were appended after the planned ones, two per study (trials, papers).
  const studies = (r.plan.studies ?? []) as { name: string; query: string }[];
  const studyOf: Record<string, { name: string }> = {};
  for (const s of round1) {
    const st = studies.find((x) => x.query === s.query);
    if (st && (s.family === 'trials' || s.family === 'papers')) studyOf[s.id] = { name: st.name };
  }
  void planned;
  const before = selectSources(input as never, { entities: r.plan.entities });
  const after = selectSources(input as never, { entities: r.plan.entities, studyOf });
  rescued += after.sources.length - before.sources.length;
  const [time, q, rep] = [dir.slice(0, 19), /-(Q\d+)-/.exec(dir)![1]!, dir.slice(-2)];
  for (const [arm, sel] of [['named12', before], ['named14', after]] as const) {
    const d = join(out, `${time}-${q}-${arm}-${rep}`);
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
    writeFileSync(join(d, 'retrieval.json'), JSON.stringify({ sources: sel.sources, dropped: sel.dropped.length }));
  }
  if (after.sources.length !== before.sources.length) {
    console.log(`${q} ${rep}: +${after.sources.length - before.sources.length} ${after.sources.filter((s) => !before.sources.some((b) => b.title === s.title)).map((s) => s.title.slice(0, 70)).join(' | ')}`);
  }
}
console.log(`sources rescued in total: ${rescued}`);
