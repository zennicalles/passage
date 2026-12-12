// A number flag says why, in words that stay true: a trial name no cited text gives, another
// passage of the same source that holds the figure, or simply not in the passage cited.
import { renderToStaticMarkup } from 'react-dom/server';
import { NumberNotFound } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { NumberFlagNote } from './CodeChecks';

const text = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const base = { sentenceIndex: 3, sentence: 'TRIUMPH-3 cut weight by 20%.', number: '20%', passageIds: ['P4'] };
const note = (extra: object) => text(<NumberFlagNote flag={NumberNotFound.parse({ ...base, ...extra })} onPassage={() => {}} />);

describe('why a number was flagged', () => {
  it('names the trial whose name no cited text gives', () => {
    expect(note({ number: '3', name: 'TRIUMPH-3' })).toBe('— The trial name TRIUMPH-3 is not in the cited passage or its source’s title (P4).');
  });
  it('points to the other passage of the same source that holds the figure', () => {
    expect(note({ foundIn: 'P21' })).toBe('— 20% is not in the passage cited (P4); it appears in P21 of the same source.');
  });
  it('otherwise says only that it is not in the passage cited, never that no cited source has it', () => {
    const plain = note({ passageIds: ['P4', 'P9'] });
    expect(plain).toBe('— 20% is not in the passages cited (P4, P9).');
    expect(plain).not.toMatch(/any cited source/);
  });
});
