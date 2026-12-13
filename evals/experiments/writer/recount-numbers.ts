/* eslint-disable no-console -- a command-line report */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkReport } from '../../../packages/research/src/render.ts';
const dir = process.argv[2]!;
let total = 0;
const kinds = { name: 0, foundIn: 0, nowhere: 0 };
for (const d of readdirSync(dir).filter((d) => d.endsWith('-w4cf'))) {
  const r = JSON.parse(readFileSync(join(dir, d, 'result.json'), 'utf8'));
  const table: { study: string }[] = [];
  for (const s of r.sentences) if (s.section === 1) table[s.paragraph] = { study: s.text.slice(0, s.text.search(/, (Design and population|Intervention or comparison|Primary result|Key secondary result):/)) };
  const check = checkReport({ sentences: r.sentences, sources: r.sources, question: JSON.parse(readFileSync(join(dir, d, 'result.json'), 'utf8')).question ?? '', table: table as never, tableSection: 1 });
  total += check.numbersNotFound.length;
  for (const n of check.numbersNotFound) kinds[n.name ? 'name' : n.foundIn ? 'foundIn' : 'nowhere']++;
  for (const n of check.numbersNotFound) console.log('   ', n.number, n.name ? `name ${n.name}` : n.foundIn ? `foundIn ${n.foundIn}` : 'not found in any cited source', '|', n.sentence.slice(0, 90));
  console.log(d.slice(0, 8), 'before', r.report.numbersNotFound.length, 'after', check.numbersNotFound.length, check.numbersNotFound.map((n) => n.number).join(' '));
}
console.log('total after', total, kinds);
