import { describe, expect, it } from 'vitest';
import { excerptsOf, resultOf, sentencesOf } from './score-deepresearch.ts';
import { createBody } from './deepresearch.ts';

const md = `# Title

## Summary

In SURMOUNT-1, tirzepatide gave **−20.9%** versus **−3.1%** for placebo [[1]](https://a.org/x)[[2]](https://www.nejm.org/doi/10.1056/NEJMoa2206038). It was well tolerated overall.

| col | col |
|---|---|
| 1 | 2 |

- A list item that cites one source [[3]](https://b.org).`;

describe('DeepResearch scoring', () => {
  it('splits sentences, keeps their citations, and drops headings and tables', () => {
    expect(sentencesOf(md)).toEqual([
      { text: 'In SURMOUNT-1, tirzepatide gave −20.9% versus −3.1% for placebo.', cited: ['1', '2'] },
      { text: 'It was well tolerated overall.', cited: [] },
      { text: 'A list item that cites one source.', cited: ['3'] },
    ]);
  });
  it("reads Valyu's excerpts, including its Python-style list string, else the snippet", () => {
    expect(excerptsOf({ locations: "[{'excerpt': 'first'}, {'excerpt': 'second'}]" })).toBe('first\n…\nsecond');
    expect(excerptsOf({ locations: [], snippet: 'snip' })).toBe('snip');
  });
  it('takes a DOI from a publisher URL for the identity match', () => {
    expect(resultOf({ url: 'https://www.nejm.org/doi/10.1056/NEJMoa2206038' }).doi).toBe('10.1056/NEJMoa2206038');
  });
  it('asks for fast mode, Markdown, and the same date range our system gets', () => {
    expect(createBody({ id: 'q', kind: 'time_scoped', question: 'Q?', dateRange: { from: '2024-01-01', to: '2024-12-31' }, expected: [] } as never))
      .toEqual({ query: 'Q?', mode: 'fast', output_formats: ['markdown'], search: { start_date: '2024-01-01', end_date: '2024-12-31' } });
  });
});

describe('full-page windows', () => {
  it('keeps a short page whole and cuts a long one to the chunks that hold the sentence', async () => {
    const { windowFor } = await import('./full-page-pairs.ts');
    expect(windowFor('short page', 'anything', 100)).toBe('short page');
    const filler = (w: string) => Array.from({ length: 20 }, () => `${w} `.repeat(9)).join('\n'); // ~1,000-char chunks
    const page = [filler('intro'), filler('methods'), 'tirzepatide reduced weight by 20.9% at week 72', filler('later')].join('\n');
    const w = windowFor(page, 'Tirzepatide reduced body weight by 20.9%.', 2_000);
    expect(w).toContain('20.9%');
    expect(w.length).toBeLessThanOrEqual(2_010);
    expect(page.length).toBeGreaterThan(2_000); // so the window really cuts
  });
});
