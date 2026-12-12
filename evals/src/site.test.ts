import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { EvalsSite } from './site.ts';

it('site/evals.json matches the schema the web page reads', () => {
  const site = EvalsSite.parse(JSON.parse(readFileSync(new URL('../site/evals.json', import.meta.url), 'utf8')));
  if (site.placeholder) expect(site.retrieval).toBeNull(); // a placeholder file never carries numbers that look measured
});
