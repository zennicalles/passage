import { describe, expect, it } from 'vitest';
import { cleanText, dropCaptions, splitPassages, trimText } from './text.ts';

const sentence = (i: number) => `Sentence number ${i} reports a hazard ratio of 0.${i} with a confidence interval.`;

describe('splitPassages', () => {
  it('cuts on sentence breaks near 900 characters and never over 1,500', () => {
    const text = Array.from({ length: 60 }, (_, i) => sentence(i)).join(' ');
    const ps = splitPassages(text);
    expect(ps.length).toBeGreaterThan(3);
    for (const p of ps) {
      expect(p.length).toBeLessThanOrEqual(1500);
      expect(p).toMatch(/\.$/);
    }
    expect(ps.join(' ')).toBe(text);
  });

  it('splits one sentence longer than 1,500 characters at spaces', () => {
    const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
    const ps = splitPassages(long);
    expect(ps.length).toBeGreaterThan(1);
    for (const p of ps) expect(p.length).toBeLessThanOrEqual(1500);
    expect(ps.join(' ')).toBe(long);
  });

  it('joins a short last piece to the one before and drops pieces with no content', () => {
    const text = `${'A long first paragraph with plenty of words in it. '.repeat(18)}\n\n**\n\nShort end here.\n\n---`;
    const ps = splitPassages(text);
    expect(ps.at(-1)).toMatch(/Short end here\.$/);
    expect(ps.some((p) => p.includes('**') || p.includes('---'))).toBe(false);
  });
});

describe('trimText', () => {
  it('cuts at a space under the limit', () => {
    expect(trimText('alpha beta gamma delta epsilon', 26)).toBe('alpha beta gamma delta');
    expect(trimText('short', 100)).toBe('short');
  });
});

describe('cleanText: Markdown escapes', () => {
  it('drops backslash escapes and keeps LaTeX', () => {
    expect(cleanText('participants aged \\>= 40 years, 1\\. item, a\\_b, \\*note\\*, \\alpha')).toBe(
      'participants aged >= 40 years, 1. item, a_b, *note*, \\alpha',
    );
  });
});

describe('dropCaptions', () => {
  it('drops a photo credit inside running text and caption lines, and keeps the sentence after them', () => {
    expect(dropCaptions('Credit: Rokas Tenys / Alamy Stock Photo In the weeks since then, labs failed to replicate it.')).toBe(
      'In the weeks since then, labs failed to replicate it.',
    );
    expect(dropCaptions('First paragraph.\nImage: a sample of LK-99 on a magnet\nSecond paragraph.')).toBe('First paragraph.\nSecond paragraph.');
    expect(dropCaptions('Photograph: Jane Doe/Getty Images\nThe trial enrolled 4,744 patients.')).toBe('The trial enrolled 4,744 patients.');
  });

  it('leaves text alone that only mentions credit', () => {
    const t = 'Credit is due to the investigators. The tax credit: 20% of costs.';
    expect(dropCaptions(t)).toBe(t);
  });
});

