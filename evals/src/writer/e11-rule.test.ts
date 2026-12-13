import { describe, expect, it } from 'vitest';
import { rulePartOf } from './e11.ts';

// The rule test's selection, fixed in the plan before any report existed.
describe('rule-test sentence selection', () => {
  const headings = ['', 'Key studies', 'The evidence', 'Safety', 'Where the studies differ, and their stated limits'];
  it('reads the headline, every answer paragraph and the whole differ section, and nothing else', () => {
    expect(rulePartOf(headings, { section: 0, paragraph: 0 })).toBe('headline');
    expect(rulePartOf(headings, { section: 0, paragraph: 1 })).toBe('answer');
    expect(rulePartOf(headings, { section: 0, paragraph: 3 })).toBe('answer');
    expect(rulePartOf(headings, { section: 4, paragraph: 2 })).toBe('limits');
    for (const section of [1, 2, 3]) expect(rulePartOf(headings, { section, paragraph: 0 })).toBeNull();
  });
  it('reads no differ sentences from a report without that heading', () => {
    expect(rulePartOf(['', 'Key studies', 'Stated limits'], { section: 2, paragraph: 0 })).toBeNull();
  });
});
