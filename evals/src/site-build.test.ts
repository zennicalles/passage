import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { EXCLUDED, MAP_FILE, tagFor } from './history/commit-map.ts';
import { buildSite, SITE_FILE } from './site-build.ts';
import { EvalsSite } from './site.ts';

vi.setConfig({ testTimeout: 60_000 });

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const committed = EvalsSite.parse(JSON.parse(readFileSync(root(SITE_FILE), 'utf8')));
const claims = (JSON.parse(readFileSync(root('claims/numbers.json'), 'utf8')) as { claims: { id: string; value: string; figures: string[] }[] }).claims;
const claim = (id: string) => claims.find((c) => c.id === id)!;

describe('site/evals.json, the evals page\'s data', () => {
  it('is a real run, not a placeholder', () => {
    expect(committed.placeholder).toBe(false);
    expect(committed.retrieval).not.toBeNull();
    expect(committed.outside).not.toBeNull();
    expect(committed.cost.runModelUsd).toBeGreaterThan(0);
  });

  it('holds no placeholder: no provisional block, no unmeasured section left empty, no waiting text', () => {
    const raw = JSON.parse(readFileSync(root(SITE_FILE), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(raw).filter((k) => ['provisional', 'rubric', 'expertReview'].includes(k))).toEqual([]);
    expect(raw.judge && 'handCheck' in (raw.judge as object)).toBe(false);
    const text = readFileSync(root(SITE_FILE), 'utf8');
    expect(text.match(/not measured|not done yet|provisional|after the report shape|more batches follow/gi) ?? []).toEqual([]);
  });

  it('names a commit a reader can follow: the page links its record/ tag', () => {
    // The page shows the run's commit as the tag record/<first 7 characters> (docs/evaluation.md explains the tags).
    const map = JSON.parse(readFileSync(fileURLToPath(new URL('../../' + MAP_FILE, import.meta.url)), 'utf8')) as { entries: { commit: string; tag: string | null }[] };
    const entry = map.entries.find((e) => e.commit.startsWith(committed.commit));
    expect(entry, `site.commit ${committed.commit} is not in the commit map`).toBeDefined();
    expect(EXCLUDED[committed.commit.slice(0, 7)]).toBeUndefined();
    expect(entry!.tag).toBe(tagFor(committed.commit));
  });

  it('is exactly what the build makes from the committed runs (rebuild: node --conditions=source src/site-build.ts)', () => {
    expect(committed).toEqual(buildSite());
  });

  it('states every figure it shares with the numbers file the same way', () => {
    const q = committed.questionSet;
    expect(claim('question-set').value).toBe(`${q.nQuestions} / ${q.nDev} / ${q.nHeldOut} / ${q.nStudies} / ${q.nReachable}`);
    const arms = committed.retrieval!.arms;
    const held = claim('heldout-retrieval').value;
    for (const a of ['baseline', 'off', 'control', 'loop'] as const) expect(held).toContain(`${a} ${arms[a]!.found}`);
    expect(held).toContain(`of ${arms.on!.total}`);
    expect(held).toMatch(new RegExp(`on ${arms.on!.found}-|on \\d+-${arms.on!.found}`));
    const theirs = committed.outside!.theirs.scores.studiesFound!;
    expect(claim('deepresearch-heldout').value).toBe(`${theirs.k}/${theirs.n}`);
    expect(claim('deployed-run-per-task').figures).toContain(`$${committed.cost.perTaskMeanUsd!.toFixed(3)}`);
  });
});
