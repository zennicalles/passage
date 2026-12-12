// Writes the passages the pipeline's select step makes from the saved Valyu responses, one JSON line each,
// with the same source and passage IDs the writer sees. Used to build test sets (e.g. planted faults) outside research.
//   node --conditions=source scripts/dump-passages.ts <out.jsonl>
import { writeFileSync } from 'node:fs';
import { selectSources } from '../src/select.ts';
import { fixtureIndex, searchesFor } from '../src/test-support/fixtures.ts';

const out = process.argv[2];
if (!out) throw new Error('usage: dump-passages.ts <out.jsonl>');

const questions = [...new Set(fixtureIndex.map((f) => f.question))].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
const lines: string[] = [];
for (const q of questions) {
  const files = fixtureIndex.filter((f) => f.question === q).map((f) => f.file);
  const { sources } = selectSources(searchesFor(...files));
  for (const s of sources) {
    for (const p of s.passages) {
      lines.push(JSON.stringify({ question: q, sourceId: s.id, passageId: p.id, kind: s.card.kind, title: s.title, url: s.url, text: p.text }));
    }
  }
  process.stdout.write(`${q} searches ${files.length} sources ${sources.length} passages ${sources.reduce((n, s) => n + s.passages.length, 0)}\n`);
}
writeFileSync(out, lines.join('\n') + '\n', 'utf8');
process.stdout.write(`wrote ${lines.length} lines\n`);
