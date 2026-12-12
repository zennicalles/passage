import { describe, expect, it } from 'vitest';
import { sentenceStart } from './sentence';

const startOf = (text: string, marker: string) => text.slice(sentenceStart(text, text.indexOf(marker)));

describe('sentenceStart', () => {
  it('finds the start of the sentence before a citation', () => {
    expect(startOf('First claim P1. Drug X lowered Y (8.1% vs 11.4%) P2.', 'P2')).toBe('Drug X lowered Y (8.1% vs 11.4%) P2.');
  });
  it('keeps a second citation in the same sentence as the first', () => {
    expect(startOf('Drug X lowered Y P1, P2.', 'P2')).toBe('Drug X lowered Y P1, P2.');
  });
  it('is not fooled by decimals or a lower-case word after a full stop', () => {
    expect(startOf('Rates were 3.8 and 4.1, e.g. in adults P3.', 'P3')).toBe('Rates were 3.8 and 4.1, e.g. in adults P3.');
  });
  it('starts after a closing quote or bracket', () => {
    expect(startOf('It was "large." (The trial) was stopped P4.', 'P4')).toBe('(The trial) was stopped P4.');
  });
});
