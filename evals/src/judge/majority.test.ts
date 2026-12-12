import { describe, expect, it } from 'vitest';
import { majorityOfThree } from './majority.ts';

describe('majority of three with a targeted third vote', () => {
  it('takes agreeing runs as they are, and asks the third vote only on splits', () => {
    const r1 = new Map([['a', 'supported'], ['b', 'partly'], ['c', 'supported']]);
    const r2 = new Map([['a', 'supported'], ['b', 'supported'], ['c', 'not']]);
    const r3 = new Map([['b', 'partly'], ['c', 'partly']]);
    const { labels, splits } = majorityOfThree(r1, r2, r3);
    expect(splits).toEqual(['b', 'c']);
    expect([...labels]).toEqual([['a', 'supported'], ['b', 'partly'], ['c', null]]); // c: three different votes
  });
});
