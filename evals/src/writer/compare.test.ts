import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// Slowest evals tests take up to 1.5 s alone; a busy PC can make that several times longer. The 5 s default
// would make the deploy gate depend on machine speed, so this file allows 60 s (a hang still fails).
vi.setConfig({ testTimeout: 60_000 });
import type { PipelineResult } from '@research-service/shared';
import { build, pairsOf, questionOf, settle, tally } from './compare.ts';

const result = (sentences: [string, string[]][], md = '# r'): PipelineResult => ({
  outcome: 'complete', headings: [],
  report: { markdown: md, citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [] },
  sources: [{ id: 'S1', passages: [{ id: 'P1', sourceId: 'S1', order: 0, text: 'Drug X cut deaths by 20%.' }, { id: 'P2', sourceId: 'S1', order: 1, text: 'In 4,000 adults.' }] }],
  sentences: sentences.map(([text, passageIds]) => ({ text, passageIds, section: 0, paragraph: 0 })),
} as unknown as PipelineResult);

describe('old shape against new, blind', () => {
  it('makes one pair per cited sentence, with opaque ids that do not reveal the arm', () => {
    const old = pairsOf(result([['X cut deaths by 20%.', ['P1']], ['No citation here.', []]]), 'old', 'Q1');
    const neu = pairsOf(result([['X cut deaths by 20%.', ['P1']]]), 'new', 'Q1');
    expect(old).toHaveLength(1); // the uncited sentence is not a judge pair (the code checks count it)
    expect(old[0]!.pair.passages).toEqual([{ id: 'P1', text: 'Drug X cut deaths by 20%.' }]);
    expect(old[0]!.pair.id).toMatch(/^w-[0-9a-f]{10}$/);
    expect(old[0]!.pair.id).not.toBe(neu[0]!.pair.id); // same sentence, different arm: different id
    expect(JSON.stringify(old[0]!.pair)).not.toMatch(/old|new/);
  });

  it('with the sources instrument, puts each source\'s line from the report\'s Sources list above its passages, under ids of its own', () => {
    const md = '# r\n\n## Sources\n\n1. [Drug X in adults \\[the X trial\\]](https://example.org/x%281%29). N Engl J Med, 2021.\n';
    const r = result([['X cut deaths by 20% in a 2021 trial.', ['P1', 'P2']]], md);
    (r.sources[0] as { url: string }).url = 'https://example.org/x(1)';
    const [withSources] = pairsOf(r, 'old', 'Q1', 'sources');
    const [plain] = pairsOf(r, 'old', 'Q1');
    expect(withSources!.pair.passages).toEqual([
      { id: 'P1', source: 'Drug X in adults [the X trial]. N Engl J Med, 2021.', text: 'Drug X cut deaths by 20%.' },
      { id: 'P2', source: 'Drug X in adults [the X trial]. N Engl J Med, 2021.', text: 'In 4,000 adults.' },
    ]);
    expect(withSources!.pair.id).not.toBe(plain!.pair.id); // labels from one instrument can never be joined to the other
  });

  it('pairs a question\'s repeats as one unit', () => {
    expect(questionOf('q07-A-r2')).toBe('q07');
    expect(questionOf('Q1')).toBe('Q1');
  });

  it('counts a shape win only when both orders pick the same report', () => {
    expect(settle({ a: 'old', choice: 'B' }, { a: 'new', choice: 'A' })).toBe('new'); // new chosen in both positions
    expect(settle({ a: 'old', choice: 'A' }, { a: 'new', choice: 'A' })).toBe('tie'); // always the first: position, not shape
    expect(settle({ a: 'old', choice: 'tie' }, { a: 'new', choice: 'tie' })).toBe('tie');
    expect(settle({ a: 'old', choice: 'A' }, undefined)).toBeNull();
  });

  it('builds, then tallies supported share per arm from labels keyed by the opaque ids ($0, no network)', () => {
    const root = mkdtempSync(join(tmpdir(), 'compare-'));
    for (const arm of ['old', 'new']) mkdirSync(join(root, arm));
    for (const q of ['Q1', 'Q2']) {
      writeFileSync(join(root, 'old', `${q}.json`), JSON.stringify({ result: result([['A.', ['P1']], ['B.', ['P2']]]), question: `question ${q}`, costUsd: 0.02, secs: 30 }));
      writeFileSync(join(root, 'new', `${q}.json`), JSON.stringify({ result: result([['A.', ['P1']], ['B.', ['P1', 'P2']]]), costUsd: 0.03, secs: 40 }));
    }
    const out = join(root, 'out');
    build({ old: join(root, 'old'), new: join(root, 'new'), out }); // in process: no child node to start, so no machine-speed timing
    const key = readFileSync(join(out, '.private', 'key.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { id: string; arm: string });
    expect(key).toHaveLength(8);
    // Labels: every new sentence supported; old supported on half.
    const labels = key.map((k, i) => ({ id: k.id, label: k.arm === 'new' || i % 2 === 0 ? 'supported' : 'partly' }));
    mkdirSync(join(out, 'judge'));
    writeFileSync(join(out, 'judge', 'labels.jsonl'), labels.map((l) => JSON.stringify(l)).join('\n') + '\n');
    tally({ out, judge: join(out, 'judge') });
    const t = JSON.parse(readFileSync(join(out, 'tally.json'), 'utf8'));
    expect(t.judge.new).toEqual({ supported: 4, n: 4, share: 1 });
    expect(t.judge.old.n).toBe(4);
    expect(t.perArm.new.meanCostUsd).toBeCloseTo(0.03);
    expect(readFileSync(join(out, '.private', 'prefer.jsonl'), 'utf8')).toContain('question Q1');
  });
});
