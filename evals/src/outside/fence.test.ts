// The brief: "Do not use the Valyu DeepResearch API or Valyu Answer API to generate the final report."
// DeepResearch is run only here, in evals/, as an outside benchmark on held-out questions; it writes no part of any
// report. This test fails if any code outside evals/ (the API and worker, the research package, the providers, the
// shared package, the web app, infra) calls the DeepResearch or Answer endpoints, uses an SDK that wraps them, or
// imports evals code. It runs in the whole-repo test run.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

// Slowest evals tests take up to 1.5 s alone; a busy PC can make that several times longer. The 5 s default
// would make the deploy gate depend on machine speed, so this file allows 60 s (a hang still fails).
vi.setConfig({ testTimeout: 60_000 });

const APP = fileURLToPath(new URL('../../../', import.meta.url));
const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'build', 'coverage', '.turbo', '.git', '.vercel', 'evals']);
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

/** What would mean product code reaches DeepResearch or Answer, or leans on evals code. */
export const FORBIDDEN: { name: string; re: RegExp }[] = [
  { name: 'DeepResearch endpoint', re: /\/v1\/deepresearch\b/i },
  { name: 'Answer endpoint', re: /\/v1\/answer\b/i },
  { name: 'SDK DeepResearch call', re: /\.deepresearch\s*\.\s*\w+\s*\(/i },
  { name: 'SDK Answer call', re: /\bvalyu\w*\s*\.\s*answer\s*\(/i },
  // The web app may read the page's results (evals/site and its JSON files, by package name or path): nothing else.
  { name: 'import of evals code', re: /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](?![^'"]*evals\/site(?:\/[\w.-]+\.json)?['"])[^'"]*\bevals\/[^'"]*['"]/ },
];
// valyu-js (the official SDK) is allowed: the providers package uses it for search only, and any DeepResearch or
// Answer call through it is caught by the code patterns above.
const FORBIDDEN_DEPS = ['valyu'];
const EVALS_EXPORTS = ['./site', './site/evals.json'];

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(name)) yield* files(path);
    } else yield path;
  }
}

export function violations(text: string): string[] {
  return FORBIDDEN.filter((f) => f.re.test(text)).map((f) => f.name);
}

describe('the DeepResearch and Answer APIs stay out of the product', () => {
  it('fires on each forbidden pattern (so a pass means something)', () => {
    expect(violations("await fetch('https://api.valyu.ai/v1/deepresearch/tasks')")).toEqual(['DeepResearch endpoint']);
    expect(violations("fetch(`${base}/v1/answer`, { method: 'POST' })")).toEqual(['Answer endpoint']);
    expect(violations('const t = await client.deepresearch.create({ query })')).toEqual(['SDK DeepResearch call']);
    expect(violations('const a = await valyu.answer(question)')).toEqual(['SDK Answer call']);
    expect(violations("import { createBody } from '../../evals/src/outside/deepresearch.ts';")).toContain('import of evals code');
    expect(violations("import { x } from 'evals/src/judge/judge.ts';")).toContain('import of evals code');
    expect(violations("const label = 'Valyu DeepResearch (fast)';")).toEqual([]); // naming it on the page is fine
    expect(violations("import { EvalsSite } from 'evals/site';\nimport data from 'evals/site/evals.json';\nimport s from '../../../evals/site/evals.sample.json';")).toEqual([]); // the page's results
  });

  it('no code outside evals/ calls DeepResearch or Answer, or imports evals code', () => {
    const hits: string[] = [];
    let scanned = 0;
    for (const path of files(APP)) {
      if (!CODE.test(path)) continue;
      scanned++;
      for (const v of violations(readFileSync(path, 'utf8'))) hits.push(`${relative(APP, path)}: ${v}`);
    }
    expect(scanned).toBeGreaterThan(50); // the walk really covered the repo
    expect(hits).toEqual([]);
  });

  it('no package outside evals/ depends on evals or on an SDK that wraps DeepResearch', () => {
    const hits: string[] = [];
    for (const path of files(APP)) {
      if (!path.endsWith('package.json')) continue;
      const pkg = JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, string> | undefined>;
      const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
      for (const d of FORBIDDEN_DEPS) if (d in deps) hits.push(`${relative(APP, path)}: depends on ${d}`);
    }
    expect(hits).toEqual([]);
  });

  it('the evals package exports only the page schema and results, never its DeepResearch runner', () => {
    const pkg = JSON.parse(readFileSync(join(APP, 'evals', 'package.json'), 'utf8')) as { exports?: Record<string, string> };
    expect(Object.keys(pkg.exports ?? {}).sort()).toEqual([...EVALS_EXPORTS].sort());
  });
});
