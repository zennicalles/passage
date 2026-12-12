import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EvalsSite } from './site.ts';
import { buildClaims, checkProse, section, type Claim } from './claims.ts';

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const stored = JSON.parse(readFileSync(root('claims/numbers.json'), 'utf8')) as { claims: Claim[] };

describe('numbers we stand behind', () => {
  it('claims/numbers.json is exactly what the committed runs give (it cannot drift from them)', () => {
    expect(stored.claims).toEqual(buildClaims());
  });

  it('every claim names its run, what it was counted on, who counted it, and its limit', () => {
    for (const c of stored.claims) for (const k of ['run', 'countedOn', 'countedBy', 'limit'] as const) expect(c[k].length, `${c.id}.${k}`).toBeGreaterThan(0);
  });

  it('refuses a number no claim holds, a word we never use, and a comparison without the like-for-like note', () => {
    const claims = stored.claims;
    expect(checkProse('The judge caught 196 of 197 planted faults.', claims)).toEqual([]);
    expect(checkProse('The judge caught 198 of 197 planted faults.', claims)).toEqual(['number not in claims/numbers.json: 198']);
    expect(checkProse('Our reports are accurate and verified.', claims)).toEqual(['word we never use: "accurate"', 'word we never use: "verified"']);
    expect(checkProse('Ours beats DeepResearch.', claims)).toEqual(['"beats" without a like-for-like note']);
    expect(checkProse('Ours beats DeepResearch on this one measure (like for like: same questions, same scorer).', claims)).toEqual([]);
  });

  it('skips code: a prompt hash in backticks or a fenced command is not a claim, but the prose around it is checked', () => {
    const claims = stored.claims;
    expect(checkProse('The prompt `4b18b581fe31` caught 196 of 197.', claims)).toEqual([]);
    expect(checkProse('Run\n```\nnpx vitest run --maxWorkers 4581\n```\nthen read 198 of them.', claims)).toEqual(['number not in claims/numbers.json: 198']);
  });

  it('reads one Markdown section up to the next heading of its level', () => {
    expect(section('# A\nx\n## Results\n196\n### sub\n197\n## Next\n198', 'Results')).toBe('196\n### sub\n197');
  });

  it('the README results section, when it exists, states only numbers from this file', () => {
    const readme = root('../README.md');
    const text = existsSync(readme) ? section(readFileSync(readme, 'utf8'), 'Results') : null;
    if (text === null) return; // no README results section yet: nothing to check
    expect(checkProse(text, stored.claims)).toEqual([]);
  });

  it('every filled number on the evals page traces to a claim', () => {
    const site = EvalsSite.parse(JSON.parse(readFileSync(root('site/evals.json'), 'utf8')));
    const allowed = new Set(stored.claims.flatMap((c) => c.figures));
    const counts: [string, number][] = [];
    if (site.judge) counts.push(['judge.pooled.k', site.judge.pooled.k], ['judge.pooled.n', site.judge.pooled.n], ['judge.falseAlarms.k', site.judge.falseAlarms.k]);
    if (site.blindReaders) counts.push(['blindReaders.nSentences', site.blindReaders.nSentences], ['blindReaders.agreement.k', site.blindReaders.agreement.k]);
    counts.push(['questionSet.nQuestions', site.questionSet.nQuestions], ['questionSet.nHeldOut', site.questionSet.nHeldOut]);
    for (const [where, n] of counts) expect(allowed.has(String(n)), where).toBe(true);
  });
});
