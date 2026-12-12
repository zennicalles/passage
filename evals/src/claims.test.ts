import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hasHistory } from './history/commit-map.ts';
import { EvalsSite } from './site.ts';
import { buildClaims, CHECKED_DOCUMENTS, checkDocument, checkProse, section, type Claim, type Setting } from './claims.ts';

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const stored = JSON.parse(readFileSync(root('claims/numbers.json'), 'utf8')) as { claims: Claim[] };
const settings = (JSON.parse(readFileSync(root('claims/settings.json'), 'utf8')) as { settings: Setting[] }).settings;

describe('numbers we stand behind', () => {
  // A reviewer must be able to open every path a claim names: tracked in git, or present in a copy without a history.
  it('every path a claim cites is in the repository', () => {
    const app = root('../');
    const tracked = hasHistory() ? execFileSync('git', ['ls-files'], { cwd: app, encoding: 'utf8', maxBuffer: 1e8 }).split('\n') : null;
    const isThere = (p: string) => (tracked ? tracked.some((t) => t === p || t.startsWith(`${p.replace(/\/$/, '')}/`)) : existsSync(`${app}${p}`));
    const missing: string[] = [];
    for (const c of stored.claims) {
      for (const k of ['run', 'countedOn', 'limit'] as const) {
        for (const [, p] of c[k].matchAll(/(?:^|[\s(,;'])((?:evals|packages|apps|infra|docs|scripts|agents|questions|src|runs|claims)\/[\w./-]*\w)/g)) {
          if (!isThere(p!) && !isThere(`evals/${p}`)) missing.push(`${c.id}.${k}: ${p}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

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

  it('a setting passes its number only on a line holding its phrase, and a setting that matches no line is reported', () => {
    const cap: Setting = { file: 'README.md', figure: '$0.40', phrase: 'spend cap', why: 'a setting' };
    const stale: Setting = { file: 'README.md', figure: '503', phrase: 'enqueue_failed', why: 'a code' };
    const text = 'The spend cap is $0.40 a task.\nThe judge caught 196 of 197.';
    expect(checkDocument('README.md', text, stored.claims, [cap, stale])).toEqual({ problems: [], unused: [stale] });
    expect(checkDocument('README.md', 'A task cost $0.40 on average.', stored.claims, [cap]).problems).toEqual(['number not in claims/numbers.json: $0.40']);
    expect(checkDocument('docs/other.md', text, stored.claims, [cap]).problems).toEqual(['number not in claims/numbers.json: $0.40']);
    // the phrase may sit in code on that line; a list's comma is not part of the number
    expect(checkDocument('README.md', '| 503 `enqueue_failed` |\nfree retries (429, 529)', stored.claims, [stale, { file: 'README.md', figure: '429', phrase: 'free retries', why: '' }, { file: 'README.md', figure: '529', phrase: 'free retries', why: '' }]).problems).toEqual([]);
  });

  it('every number in the README and the docs is a claim or a setting named for its line, and every setting is used', () => {
    for (const file of CHECKED_DOCUMENTS) {
      const path = root(`../${file}`);
      if (!existsSync(path)) continue;
      const { problems, unused } = checkDocument(file, readFileSync(path, 'utf8'), stored.claims, settings);
      expect(problems, file).toEqual([]);
      expect(unused.map((u) => `${u.figure} ("${u.phrase}")`), `${file}: settings that match no line`).toEqual([]);
    }
  });

  it('every setting names a checked document and gives its reason', () => {
    for (const s of settings) {
      expect(CHECKED_DOCUMENTS, s.figure).toContain(s.file);
      expect(s.phrase.length > 0 && s.why.length > 0, `${s.file} ${s.figure}`).toBe(true);
    }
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
