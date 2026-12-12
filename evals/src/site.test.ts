import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { EvalsSite } from './site.ts';

it('site/evals.json matches the schema the web page reads', () => {
  const site = EvalsSite.parse(JSON.parse(readFileSync(new URL('../site/evals.json', import.meta.url), 'utf8')));
  if (site.placeholder) expect(site.retrieval).toBeNull(); // a placeholder file never carries numbers that look measured
});

it('site/evals.sample.json (invented numbers, for testing the page only) matches the schema and is marked as such', () => {
  const sample = EvalsSite.parse(JSON.parse(readFileSync(new URL('../site/evals.sample.json', import.meta.url), 'utf8')));
  expect(sample.placeholder).toBe(true);
  expect(sample.runId).toMatch(/^SAMPLE/);
  expect(sample.limits.join(' ')).toMatch(/invented/);
});
