/* eslint-disable no-console */
// W10's free check: for each tuning question, does the writer's input differ between the saved named studies (old
// matching) and the retrieval side's re-matched ones (new)? Compares the passages that reach the prompt and the list of studies
// the writer is told were searched for and found. No model call.
//   node --conditions=source evals/experiments/writer/w10-check.ts <evidence dir> <re-matched dir>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { NamedStudy, Source } from '@research-service/shared';
import { searchedFor, writerInput } from '../../../packages/research/src/write.ts';

const [evidenceDir, namedDir] = process.argv.slice(2);
if (!evidenceDir || !namedDir) throw new Error('usage: w10-check.ts <evidence dir> <re-matched dir>');
let differ = 0;
for (const file of readdirSync(namedDir).filter((f) => f.endsWith('.json')).sort()) {
  const run = file.replace(/\.json$/, '');
  const r = JSON.parse(readFileSync(join(evidenceDir, run, 'result.json'), 'utf8')) as { sources: Source[]; namedStudies?: NamedStudy[] };
  const q = (JSON.parse(readFileSync(join(evidenceDir, run, 'run.json'), 'utf8')) as { question: string }).question;
  const old = r.namedStudies ?? [];
  const neu = JSON.parse(readFileSync(join(namedDir, file), 'utf8')) as NamedStudy[];
  const a = writerInput(q, [], r.sources, old);
  const b = writerInput(q, [], r.sources, neu);
  const la = searchedFor(old, a.sources);
  const lb = searchedFor(neu, b.sources);
  const samePassages = a.passageIds.join() === b.passageIds.join();
  const sameList = JSON.stringify(la) === JSON.stringify(lb);
  const left = la.filter((x) => !lb.some((y) => y.name === x.name)).map((x) => x.name);
  const gone = a.passageIds.filter((id) => !b.passageIds.includes(id)).length;
  const added = b.passageIds.filter((id) => !a.passageIds.includes(id)).length;
  if (!samePassages || !sameList) differ++;
  console.log(`${run.padEnd(20)} input ${samePassages ? 'same' : `differs (+${added} -${gone} passages)`} | names list ${sameList ? 'same' : `differs (${la.length} -> ${lb.length})`}${left.length ? ` | leave: ${left.join('; ')}` : ''}`);
}
console.log(`QUESTIONS WHOSE INPUT DIFFERS: ${differ}`);
