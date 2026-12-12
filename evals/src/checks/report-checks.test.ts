import { completedTask, failedTask } from '@research-service/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { checkTask, type CheckResult } from './report-checks.ts';

const statusOf = (results: CheckResult[], name: string) => results.find((r) => r.name === name)?.status;
const clone = <T>(x: T): T => structuredClone(x);
const sentences = [
  { text: 'Semaglutide was tested against placebo in a randomised trial.', passageIds: ['P1'], section: 0, paragraph: 0 },
  { text: 'Fewer patients had a major cardiovascular event with semaglutide (6.5%) than with placebo (8.0%), a hazard ratio of 0.80.', passageIds: ['P2'], section: 0, paragraph: 0 },
];

describe('checkTask on the contract example of a completed task', () => {
  it('passes every check it can decide, and says which it cannot', () => {
    const r = checkTask({ task: completedTask, sentences });
    expect(r.filter((x) => x.status === 'fail')).toEqual([]);
    expect(statusOf(r, 'steps_within_limit')).toBe('not_measured');
  });
});

describe('each check fails when its rule is broken', () => {
  it('cost over the cap', () => {
    const t = clone(completedTask);
    t.costUsd = 0.5; t.cost.spentUsd = 0.5;
    expect(statusOf(checkTask({ task: t }), 'cost_within_cap')).toBe('fail');
  });
  it('a source no search returned (an invented source)', () => {
    const t = clone(completedTask);
    t.sources![0]!.foundBy = ['search-1-07'];
    expect(statusOf(checkTask({ task: t }), 'no_invented_sources')).toBe('fail');
  });
  it('a search with no Valyu tx_id in the ledger', () => {
    expect(statusOf(checkTask({ task: completedTask, ledgerTxIds: {} }), 'no_invented_sources')).toBe('fail');
  });
  it('a sentence citing a passage that does not exist', () => {
    const bad = [...sentences, { text: 'An invented claim.', passageIds: ['P99'], section: 0, paragraph: 1 }];
    expect(statusOf(checkTask({ task: completedTask, sentences: bad }), 'citations')).toBe('fail');
  });
  it('a citation link pointing at another source', () => {
    const t = clone(completedTask);
    t.report!.markdown = t.report!.markdown.replace('[P1](https://clinicaltrials.gov/study/NCT03574597)', '[P1](https://example.com/x)');
    expect(statusOf(checkTask({ task: t }), 'links_in_markdown')).toBe('fail');
  });
  it('passes a link the renderer percent-encoded, and parts by kind that each round up (seen on the deployed run)', () => {
    const t = clone(completedTask);
    const src = t.sources!.find((x) => x.passages.some((p) => p.id === 'P1'))!;
    src.url = 'https://www.thelancet.com/journals/lanhae/article/PIIS2352-3026(23)00372-1/fulltext';
    t.report!.markdown = t.report!.markdown.replace('[P1](https://clinicaltrials.gov/study/NCT03574597)', '[P1](https://www.thelancet.com/journals/lanhae/article/PIIS2352-3026%2823%2900372-1/fulltext)');
    expect(statusOf(checkTask({ task: t }), 'links_in_markdown')).toBe('pass');
    const c = clone(completedTask);
    const total = c.cost.spentUsd + c.cost.possiblyChargedUsd;
    const k = c.cost.byKind as Record<string, number>;
    const keys = Object.keys(k);
    for (const key of keys) k[key] = 0;
    k[keys[0]!] = total + 1e-6; // one millionth over: what 6-decimal rounding of three parts can give
    expect(statusOf(checkTask({ task: c }), 'cost_adds_up')).toBe('pass');
    k[keys[0]!] = total + 1e-4;
    expect(statusOf(checkTask({ task: c }), 'cost_adds_up')).toBe('fail');
  });
  it('a family that does not match its dataset', () => {
    const t = clone(completedTask);
    t.sources![0]!.family = 'web';
    expect(statusOf(checkTask({ task: t }), 'metadata_kept')).toBe('fail');
  });
  it('more paid calls than the limit', () => {
    expect(statusOf(checkTask({ task: completedTask, ledgerPaidCalls: 31 }), 'steps_within_limit')).toBe('fail');
  });
  it('a task that breaks the contract is reported as one failed check, not crashed on', () => {
    const r = checkTask({ task: { ...completedTask, report: undefined } });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ name: 'contract', status: 'fail' });
  });
});

describe('a failed task', () => {
  it('marks the report checks not_measured instead of passing them', () => {
    const r = checkTask({ task: failedTask });
    expect(statusOf(r, 'citations')).toBe('not_measured');
    expect(statusOf(r, 'cost_within_cap')).toBe('pass');
  });
});
