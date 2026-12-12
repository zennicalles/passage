import { Report, Source, type WrittenSentence } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { checkSentences, numbersIn } from './check.ts';
import { buildReport, markdownUrl, renderMarkdown } from './render.ts';
import { selectSources } from './select.ts';
import { searchesFor } from './test-support/fixtures.ts';

function source(id: string, url: string, title: string, passages: [string, string][], extra: Partial<Source> = {}): Source {
  return Source.parse({
    id,
    url,
    title,
    links: [{ url, source: 'valyu/valyu-pubmed' }],
    source: 'valyu/valyu-pubmed',
    family: 'papers',
    valyuId: id,
    publicationDate: '2022-08-27',
    metadata: {},
    card: { kind: 'paper', publicationDate: '2022-08-27' },
    passages: passages.map(([pid, text], order) => ({ id: pid, sourceId: id, order, text })),
    foundBy: ['search-1-00'],
    ...extra,
  });
}

const S1 = source('S1', 'https://pubmed.ncbi.nlm.nih.gov/36027570', 'Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction', [
  ['P1', 'Over a median of 2.3 years, the primary outcome occurred in 512 of 3131 patients (16.4%) in the dapagliflozin group and in 610 of 3132 patients (19.5%) in the placebo group (hazard ratio, 0.82; 95% CI, 0.73 to 0.92; P<0.001).'],
  ['P2', 'A total of 6263 patients were randomized.'],
]);
const S2 = source(
  'S2',
  'https://www.thelancet.com/journals/lancet/article/PIIS0140-6736(22)01429-5/fulltext',
  'Empagliflozin [EMPEROR] pooled analysis',
  [['P3', 'In the pooled analysis of 9718 patients, empagliflozin reduced the risk of cardiovascular death or hospitalisation for heart failure.']],
);
const sources = [S1, S2];

const sentence = (text: string, passageIds: string[], section = 0, paragraph = 0): WrittenSentence => ({ text, passageIds, section, paragraph });

describe('renderMarkdown', () => {
  const md = renderMarkdown({
    headings: ['Main findings', 'Pooled evidence'],
    sources,
    sentences: [
      sentence('Dapagliflozin lowered the primary outcome (hazard ratio 0.82; 95% CI 0.73 to 0.92) [P1].', ['P1']),
      sentence('The trial randomized 6263 patients.', ['P2']),
      sentence('A pooled analysis of 9718 patients pointed the same way [P3, P1].', ['P3', 'P1'], 1, 0),
      sentence('Results held across ejection fractions.', ['P1'], 1, 1),
    ],
  });

  it('turns each citation into a link before the full stop', () => {
    expect(md).toContain('0.73 to 0.92) [P1](https://pubmed.ncbi.nlm.nih.gov/36027570).');
    expect(md).toContain('The trial randomized 6263 patients [P2](https://pubmed.ncbi.nlm.nih.gov/36027570).');
  });

  it('gives one link per passage in a multi-citation, and escapes brackets in URLs', () => {
    expect(md).toContain(
      'pointed the same way [P3](https://www.thelancet.com/journals/lancet/article/PIIS0140-6736%2822%2901429-5/fulltext), [P1](https://pubmed.ncbi.nlm.nih.gov/36027570).',
    );
  });

  it('writes headings and paragraph breaks', () => {
    expect(md).toMatch(/^## Main findings\n\nDapagliflozin/);
    expect(md).toContain('\n\n## Pooled evidence\n\nA pooled analysis');
    expect(md).toContain('[P1](https://pubmed.ncbi.nlm.nih.gov/36027570).\n\nResults held');
  });

  it('ends with a Sources list of the cited sources, in the order first cited, titles escaped', () => {
    const list = md.slice(md.indexOf('## Sources'));
    expect(list).toBe(
      '## Sources\n\n' +
        '- S1. [Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction](https://pubmed.ncbi.nlm.nih.gov/36027570). PubMed, 2022.\n' +
        '- S2. [Empagliflozin \\[EMPEROR\\] pooled analysis](https://www.thelancet.com/journals/lancet/article/PIIS0140-6736%2822%2901429-5/fulltext). PubMed, 2022.\n',
    );
  });

  it('leaves out an uncited source and a citation to a passage we do not hold', () => {
    const out = renderMarkdown({ headings: [''], sources, sentences: [sentence('Only one.', ['P2', 'P99'])] });
    expect(out).toContain('Only one [P2](https://pubmed.ncbi.nlm.nih.gov/36027570).');
    expect(out).not.toContain('P99');
    expect(out).not.toContain('S2.');
    expect(out).not.toContain('## \n');
  });

  it('markdownUrl encodes only what breaks a Markdown link', () => {
    expect(markdownUrl('https://a.org/x (1)/<y>?q=a%20b')).toBe('https://a.org/x%20%281%29/%3Cy%3E?q=a%20b');
  });
});

describe('checkSentences', () => {
  const passages = sources.flatMap((s) => s.passages);

  it('passes correct sentences', () => {
    const r = checkSentences(
      [
        sentence('The primary outcome occurred in 16.4% with dapagliflozin and 19.5% with placebo [P1].', ['P1']),
        sentence('In all, 6,263 patients took part [P2].', ['P2']),
        sentence('SGLT2 inhibitors such as empagliflozin helped in 9718 patients [P3].', ['P3']),
      ],
      passages,
    );
    expect(r).toEqual({ ok: true, issues: [], numbersNotFound: [], citationCheck: { cited: 3, resolved: 3 } });
  });

  it('flags a missing citation and an unknown passage id', () => {
    const r = checkSentences([sentence('No citation here.', []), sentence('Invented [P42].', ['P42'])], passages);
    expect(r.ok).toBe(false);
    expect(r.issues).toEqual([
      { sentenceIndex: 0, kind: 'no_citation' },
      { sentenceIndex: 1, kind: 'unknown_passage', passageId: 'P42' },
    ]);
    expect(r.citationCheck).toEqual({ cited: 1, resolved: 0 });
  });

  it('flags a changed figure and a swapped citation, in the agreed shape', () => {
    const r = checkSentences(
      [
        sentence('The hazard ratio was 0.83 [P1].', ['P1']),
        sentence('A total of 6263 patients were randomized [P3].', ['P3']),
      ],
      passages,
    );
    expect(r.ok).toBe(true);
    expect(r.numbersNotFound).toEqual([
      { sentence: 'The hazard ratio was 0.83.', sentenceIndex: 0, number: '0.83', passageIds: ['P1'] },
      { sentence: 'A total of 6263 patients were randomized.', sentenceIndex: 1, number: '6263', passageIds: ['P3'] },
    ]);
  });

  it('reads ids from the text too, and does not count a citation twice', () => {
    const r = checkSentences([sentence('Both agree [P1, P3].', ['P1'])], passages);
    expect(r.citationCheck).toEqual({ cited: 2, resolved: 2 });
  });

  it('numbersIn: thousands separators, decimals, and digits inside names', () => {
    expect(numbersIn('17,604 adults; HR 0.80; SGLT2, PCSK9 and HbA1c; GLP-1; 95% CI 0.72-0.90')).toEqual([
      '17604',
      '0.80',
      '1',
      '95',
      '0.72',
      '0.90',
    ]);
  });
});

describe('buildReport on real passages (SELECT, saved searches)', () => {
  const { sources: real } = selectSources(searchesFor('c-abstracts-Q1-', 'e1-trials-Q1-'));
  const all = real.flatMap((s) => s.passages);
  const find = (needle: string) => {
    const p = all.find((x) => x.text.includes(needle));
    if (!p) throw new Error(`no passage with ${needle}`);
    return p.id;
  };
  const enrolled = find('17604');
  const hr = find('0.80');

  it('a correct hand-written report passes every check and matches the Report schema', () => {
    const { report, check } = buildReport({
      headings: ['Cardiovascular outcomes'],
      sources: real,
      sentences: [
        sentence(`SELECT enrolled 17604 adults with overweight or obesity and no diabetes [${enrolled}].`, [enrolled]),
        sentence(`Semaglutide lowered major adverse cardiovascular events, hazard ratio 0.80 [${hr}].`, [hr]),
      ],
    });
    expect(check.ok).toBe(true);
    expect(report.numbersNotFound).toEqual([]);
    expect(() => Report.parse(report)).not.toThrow();
    expect(report.markdown).toContain('## Sources');
  });

  it('a partial report carries its note', () => {
    const { report } = buildReport({ headings: [], sources: real, sentences: [sentence(`x [${hr}].`, [hr])], note: 'Stopped at 80% of the cap.' });
    expect(report.note).toBe('Stopped at 80% of the cap.');
  });
});
