import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { answerSentences, checkReport, checkSentence } from './subgroup-check.ts';

const passages = new Map([
  ['P1', 'Among patients receiving invasive mechanical ventilation, the rate ratio was 0.64 (95% CI 0.51 to 0.81).'],
  ['P2', 'Overall the rate ratio was 0.83. ' + 'x'.repeat(300) + ' Results in those on oxygen are reported elsewhere.'],
]);

describe('subgroup-figure check', () => {
  it('reads only the headline and answer, without bold marks, split at sentence ends before a capital', () => {
    expect(answerSentences('**Head line.** Second one? third stays. Fourth.\n\n## Key studies\nAmong those, RR 0.5.')).toEqual(['Head line.', 'Second one? third stays.', 'Fourth.\n']);
  });

  it('passes a ratio whose group words sit near it in the cited passage', () => {
    expect(checkSentence('Among patients receiving invasive ventilation, dexamethasone lowered deaths (rate ratio 0.64) [P1](u).', passages)).toEqual({ candidate: true, fires: false });
  });

  it('fires when the group words are far from the ratio, or the ratio is not in the cited passages', () => {
    expect(checkSentence('In those on oxygen, the rate ratio was 0.83 [P2](u).', passages)).toEqual({ candidate: true, fires: true });
    expect(checkSentence('Among patients receiving invasive ventilation, the rate ratio was 0.71 [P1](u).', passages)).toEqual({ candidate: true, fires: true });
  });

  it('skips a sentence without both a ratio and a group phrase', () => {
    expect(checkSentence('The rate ratio was 0.83 [P2](u).', passages).candidate).toBe(false);
    expect(checkSentence('Among patients receiving invasive ventilation, deaths fell [P1](u).', passages).candidate).toBe(false);
  });

  it('counts per sentence over a report', () => {
    const md = 'Among patients receiving invasive ventilation, the rate ratio was 0.64 [P1](u). In those on oxygen, the rate ratio was 0.83 [P2](u).\n\n## Sources';
    expect(checkReport({ markdown: md, sources: [{ passages: [...passages].map(([id, text]) => ({ id, text })) }] }).map((x) => x.fires)).toEqual([false, true]);
  });

  it('runs/subgroup-check/code.json is consistent', () => {
    const c = JSON.parse(readFileSync(new URL('../../runs/subgroup-check/code.json', import.meta.url), 'utf8')) as { candidates: number; fires: number; window: number };
    expect(c.fires).toBeLessThanOrEqual(c.candidates);
    expect(c.window).toBe(120);
  });
});
