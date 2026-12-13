// For each report: trial-row result cells (Primary / Key secondary result on a row code can tie to a held trial)
// and how many cite that trial's own registry record or a paper linked to it. Same rule for every arm.
//
//   node --conditions=source evals/experiments/writer/measure-own.ts <report dir> ...   (each dir holds result.json)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PipelineResult, Source } from '@research-service/shared';
import { trialOf } from '../../../packages/research/src/write.ts';

const RESULT = /^(.*), (Primary result|Key secondary result): /;
const rows: string[] = ['report\ttrial-row result cells\tciting own\tnumbers not found\ttrial flags'];
for (const dir of process.argv.slice(2)) {
  const r = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')) as PipelineResult;
  const trials = r.sources.filter((s) => s.card.kind === 'trial');
  const sourceOf = new Map<string, Source>();
  for (const s of r.sources) for (const p of s.passages) sourceOf.set(p.id, s);
  const byRow = new Map<number, typeof r.sentences>();
  for (const s of r.sentences) if (s.section === 1) byRow.set(s.paragraph, [...(byRow.get(s.paragraph) ?? []), s]);
  let cells = 0;
  let own = 0;
  for (const cellsOfRow of byRow.values()) {
    const study = RESULT.exec(cellsOfRow.find((c) => RESULT.test(c.text))?.text ?? '')?.[1];
    if (!study) continue;
    // The row's trial: by its name, else by a cited registry record or linked paper (as layOut does with sourceId).
    const cited = cellsOfRow.flatMap((c) => c.passageIds.map((id) => sourceOf.get(id))).filter((s): s is Source => !!s);
    const nct = trialOf(study, cited.find((s) => s.card.kind === 'trial' || s.trialNctId), trials);
    if (!nct) continue;
    const isOwn = (s?: Source) => !!s && ((s.card.kind === 'trial' && s.card.nctId === nct) || s.trialNctId === nct);
    for (const c of cellsOfRow.filter((x) => RESULT.test(x.text))) {
      cells++;
      if (c.passageIds.some((id) => isOwn(sourceOf.get(id)))) own++;
    }
  }
  rows.push([dir.split(/[\\/]/).pop(), cells, own, r.report.numbersNotFound.length, r.report.trialFlags?.length ?? 0].join('\t'));
}
process.stdout.write(`${rows.join('\n')}\n`);
