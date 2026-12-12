import { renderToStaticMarkup } from 'react-dom/server';
import { EvalsSite } from 'evals/site';
import placeholder from 'evals/site/evals.json';
import { describe, expect, it } from 'vitest';
import { SAMPLE_SITE } from '../tests/evals-sample';
import { EvalsReport } from './EvalsReport';

const text = (site: EvalsSite) => renderToStaticMarkup(<EvalsReport site={site} />).replace(/<[^>]+>/g, ' ');

describe('EvalsReport', () => {
  it('the committed site file matches the shared schema', () => {
    expect(EvalsSite.safeParse(placeholder).success).toBe(true);
  });

  it('while the file is a placeholder: shows a banner and no result numbers', () => {
    const out = text(EvalsSite.parse({ ...placeholder, placeholder: true, retrieval: null, judge: null, rubric: null, reliability: [], limits: [] }));
    expect(out).toContain('No evaluation has run yet');
    expect(out.match(/not measured yet/g)!.length).toBeGreaterThanOrEqual(5);
    expect(out).not.toMatch(/\d+%/);
  });

  it('with results: every arm, the verdicts, and the follow-up finds', () => {
    expect(EvalsSite.safeParse(SAMPLE_SITE).success).toBe(true);
    const out = text(SAMPLE_SITE);
    expect(out).not.toContain('No evaluation has run yet');
    for (const name of ['One plain search', 'Pipeline, no follow-up', 'Same spend, wider first round', 'Pipeline with follow-up']) expect(out).toContain(name);
    expect(out).toContain('Cannot tell apart on 40 questions');
    expect(out).toContain('Pipeline, no follow-up found more');
    expect(out).toContain('SAMPLE-TRIAL');
    expect(out).toContain('Hand check: not done yet');
    expect(out).toContain('Report quality: not measured yet');
  });
});
