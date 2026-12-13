/* eslint-disable no-console -- a command-line report */
// Re-run the code checks on a run's saved writer answers, with no model call: what would the re-ask have asked?
//   node --conditions=source evals/experiments/writer/recheck.ts <e10 runs dir> <replay out dir> <label> <run ids...>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Source } from '@research-service/shared';
import { checkReport } from '../../../packages/research/src/render.ts';
import { layOut, sourceWordProblems, TABLE_SECTION, WriterOutput } from '../../../packages/research/src/write.ts';

const [from, out, label, ...ids] = process.argv.slice(2);
for (const id of ids) {
  const runDir = readdirSync(from!).find((d) => d.endsWith(`-${id}`))!;
  const { sources } = JSON.parse(readFileSync(join(from!, runDir, 'result.json'), 'utf8')) as { sources: Source[] };
  const calls = JSON.parse(readFileSync(join(out!, `${id}-${label}`, 'model-calls.json'), 'utf8')) as { text: string }[];
  calls.forEach((c, attempt) => {
    let parsed;
    try {
      parsed = WriterOutput.safeParse(JSON.parse(c.text));
    } catch {
      console.log(`${id} attempt ${attempt}: not JSON (cut off)`);
      return;
    }
    if (!parsed.success) return console.log(`${id} attempt ${attempt}: wrong shape`);
    const laid = layOut(parsed.data, sources);
    const check = checkReport({ sentences: laid.sentences, sources, question: '', table: laid.table, tableSection: TABLE_SECTION });
    const w = sourceWordProblems(laid, sources, check);
    const show = (m: Map<number, string[]>) => [...m].map(([i, v]) => `[${v.join(',')}] ${laid.sentences[i]!.text.slice(0, 90)}`);
    console.log(`${id} attempt ${attempt}: years ${w.years.size}, kinds ${w.kinds.size}, issues ${check.issues.length}`);
    for (const l of [...show(w.years), ...show(w.kinds)]) console.log('   ', l);
  });
}
