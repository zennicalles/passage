import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FAMILY_SEARCH } from '../../../../packages/research/src/families.ts';
import { sameTitle } from '../../../../packages/research/src/select.ts';
const cache = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as Record<string, { results: { title?: string }[] }>;
let names = 0, titled = 0, found = 0;
const miss: string[] = [];
for (const d of readdirSync(process.argv[3]!).filter((x) => x.includes('-titles15b-'))) {
  const r = JSON.parse(readFileSync(join(process.argv[3]!, d, 'retrieval.json'), 'utf8')) as { titles: Record<string, string> };
  for (const t of Object.values(r.titles)) {
    titled++;
    const res = cache[JSON.stringify([t, FAMILY_SEARCH.papers])]?.results ?? [];
    if (res.some((x) => sameTitle(x.title ?? '', t))) found++; else miss.push(`${d.slice(20)}: ${t}`);
  }
}
for (const d of readdirSync('experiments/retrieval/e3').filter((x) => /-named-r\d$/.test(x))) {
  try { names += (JSON.parse(readFileSync(join('experiments/retrieval/e3', d, 'retrieval.json'), 'utf8')).plan.studies ?? []).length; } catch { /* Q6 */ }
}
process.stdout.write(`names ${names}, titled ${titled}, title search returned a paper with that title ${found}\n${miss.join('\n')}\n`);
