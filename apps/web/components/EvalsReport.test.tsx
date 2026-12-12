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
    for (const name of ['One plain search', 'Pipeline, no follow-up', 'Extra searches, unaimed', 'Pipeline with follow-up']) expect(out).toContain(name);
    expect(out).toContain('Cannot tell apart on 40 questions');
    expect(out).toContain('Pipeline, no follow-up found more');
    expect(out).toContain('SAMPLE-TRIAL');
    expect(out).toContain('Hand check: not done yet');
    expect(out).toContain('Report quality: not measured yet');
  });

  it('harness and outside comparisons: one table each, ranges, caveats, and the not-like-for-like notes', () => {
    const out = text(SAMPLE_SITE);
    expect(out).toContain('Fixed pipeline, Haiku writer');
    expect(out).toContain('agent loop, one tool · claude-haiku-5-5');
    expect(out).toContain('52–78%'); // a rate always comes with its range
    expect(out).toContain('Cannot tell apart on 27 questions');
    expect(out).toContain('Not like for like.');
    expect(out).toContain('Valyu DeepResearch (fast)');
    expect(out).toContain('SAMPLE: not measured for theirs (no sentence-level citations).'); // sameMethod false prints its note
    expect(out).not.toContain('SAMPLE: same identity match on cited sources.'); // sameMethod true does not
    expect(out.match(/What this shows/g)).toHaveLength(2);
    expect(out).toContain('not measured'); // a null score is never a zero
  });

  it('the checker candidates, blind readers and the review labelled as one model’s', () => {
    const out = text(SAMPLE_SITE);
    expect(out).toMatch(/claude-sonnet-5-5\s+chosen/);
    expect(out).toContain('6 of 100 clean sentences by mistake');
    expect(out).toMatch(/kappa\s+0\.71/);
    expect(out).toContain('One model’s review, not a score');
    expect(out).toContain('in 3 of 5 reports');
  });

  it('raw outputs: lists the run’s own files and the rerun command', () => {
    const html = renderToStaticMarkup(<EvalsReport site={SAMPLE_SITE} runFiles={[{ file: 'run.json', about: 'every task and its scores' }]} />);
    expect(html).toContain(`href="${SAMPLE_SITE.runsUrl}run.json"`);
    expect(html).toContain(SAMPLE_SITE.rerun!);
  });
});
