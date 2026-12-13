import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkReport, labelOf, wordsOf, type LabelReport } from './label-check.ts';

const report = (rows: string[], sources: LabelReport['sources']): LabelReport => ({
  question: 'Does dexamethasone reduce mortality in COVID-19?',
  markdown: ['## Answer', 'text', '', '## Key studies', '', '| Study | Design | Finding |', '| --- | --- | --- |', ...rows, '', '## Sources', '1. x'].join('\n'),
  sources,
});
const src = (id: string, passage: string, text: string, title = '') => ({ id, title, passages: [{ id: passage, text }] });

describe('study-label check', () => {
  it('cuts the label at the first unescaped bar and keeps only distinguishing words', () => {
    expect(labelOf('| A \\| B trial | RCT | x [P1](u) |')).toBe('A \\| B trial');
    // generic words, short words, digits and question words go; accents and punctuation are dropped
    expect(wordsOf('High-dose dexamethasone trial (Bogotá, 2021)', 'Does dexamethasone reduce mortality?')).toEqual(['high-dose', 'bogota']);
  });

  it('fires the narrow form on a place the cited source lacks and another source has', () => {
    const r = report(['| High vs low dose dexamethasone trial (Oklahoma) | RCT | fewer deaths [P1](u) |'], [
      src('S1', 'P1', 'A randomised trial in Spain of high-dose dexamethasone.'),
      src('S2', 'P2', 'A trial run in Oklahoma.'),
    ]);
    expect(checkReport(r)).toEqual([{ label: 'High vs low dose dexamethasone trial (Oklahoma)', broad: true, narrow: true }]);
  });

  it('fires only the broad form when the missing word is in no held source, or is not capitalised', () => {
    const r = report(['| RECOVERY (Oxford) | RCT | x [P1](u) |', '| RECOVERY ventilated subgroup | RCT | x [P1](u) |'], [
      src('S1', 'P1', 'The RECOVERY trial.'),
      src('S2', 'P2', 'Patients who were ventilated.'),
    ]);
    expect(checkReport(r).map((x) => [x.broad, x.narrow])).toEqual([[true, false], [true, false]]);
  });

  it('does not fire when every word is in the cited source, title and hyphen-free forms included', () => {
    const r = report(['| CoDEX high-dose (Tomazini) | RCT | x [P1](u) |'], [src('S1', 'P1', 'A highdose regimen.', 'CoDEX, Tomazini et al')]);
    expect(checkReport(r)).toEqual([{ label: 'CoDEX high-dose (Tomazini)', broad: false, narrow: false }]);
  });

  it('runs/label-check/code.json lists one label per narrow fire', () => {
    const code = JSON.parse(readFileSync(new URL('../../runs/label-check/code.json', import.meta.url), 'utf8')) as { narrow: number; narrowLabels: string[]; broad: number; rows: number };
    expect(code.narrowLabels).toHaveLength(code.narrow);
    expect(code.narrow).toBeLessThanOrEqual(code.broad);
    expect(code.broad).toBeLessThanOrEqual(code.rows);
  });
});
