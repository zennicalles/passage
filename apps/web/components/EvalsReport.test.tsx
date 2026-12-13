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

  const NOTHING_RUN = { retrieval: null, judge: null, rubric: null, blindReaders: null, harness: null, outside: null, expertReview: null, reliability: [], limits: [] };

  it('a section with no result is left out, not shown as a placeholder', () => {
    const out = text(EvalsSite.parse({ ...placeholder, placeholder: false, ...NOTHING_RUN, blindReaders: SAMPLE_SITE.blindReaders }));
    expect(out).toContain('Do independent readers agree with the checker?');
    for (const gone of ['Does it find the studies that matter?', 'Does the checker catch wrong claims?', 'Are the reports good answers?', 'Does it survive faults?']) expect(out).not.toContain(gone);
    expect(out).not.toMatch(/not measured yet|not done yet|Provisional|after the report shape/);
  });

  it('the committed site file renders with no placeholder words', () => {
    const out = text(EvalsSite.parse(placeholder));
    expect(out).not.toMatch(/not measured yet|not done yet|Provisional|after the report shape|more batches follow|Layout preview/);
    expect(out).not.toMatch(/\bUnsure\b|heldout-|\brun heldout/);
    expect(out).toContain('As “partly”: of the faults caught');
  });

  it('results stay open; supporting detail is folded on the page, each with what it shows and where the full account is', () => {
    const html = renderToStaticMarkup(<EvalsReport site={EvalsSite.parse(placeholder)} />);
    const folded = [...html.matchAll(/<details data-folded[\s\S]*?<\/details>/g)].map((m) => m[0]);
    expect(folded.length).toBeGreaterThanOrEqual(3);
    for (const f of folded) expect(f).toContain('Full account: docs/evaluation.md');
    const outside = folded.reduce((h, f) => h.replace(f, ''), html);
    expect(outside).toContain('Planted faults the checker caught'); // the checker's floor stays open
    expect(outside).toContain('Share of expected studies found'); // so does the retrieval table
    expect(outside).toContain('Does it survive faults?');
    expect(folded.join('')).toContain('How the checker model was chosen');
  });

  it('a layout preview says its numbers are invented', () => {
    expect(text(EvalsSite.parse({ ...placeholder, placeholder: true }))).toContain('The numbers on this page are invented');
  });

  it('with results: every arm, the verdicts, and the follow-up finds', () => {
    expect(EvalsSite.safeParse(SAMPLE_SITE).success).toBe(true);
    const out = text(SAMPLE_SITE);
    for (const name of ['One plain search', 'Pipeline, named-study search off', 'Extra searches, not by name', 'Pipeline with named-study search']) expect(out).toContain(name);
    expect(out).toContain('The range includes zero: 40 questions cannot tell these two apart');
    expect(out).toContain('Pipeline, named-study search off found more');
    expect(out).toContain('SAMPLE-TRIAL');
    expect(out).not.toContain('Hand check');
    expect(out).not.toContain('Are the reports good answers?');
  });

  it('harness and outside comparisons: one table each, ranges, caveats, and the not-like-for-like notes', () => {
    const out = text(SAMPLE_SITE);
    expect(out).toContain('Fixed pipeline, Haiku writer');
    expect(out).toContain('agent loop, one tool · writer: claude-haiku-5-5');
    expect(out).toContain('52–78%'); // a rate always comes with its range
    expect(out).toContain('The range includes zero: 27 questions cannot tell these two apart');
    expect(out).toContain('Not like for like.');
    expect(out).toContain('Valyu DeepResearch (fast)');
    expect(out).toContain('SAMPLE: not measured for theirs (no sentence-level citations).'); // sameMethod false prints its note
    expect(out).not.toContain('SAMPLE: same identity match on cited sources.'); // sameMethod true does not
    expect(out.match(/What this shows/g)).toHaveLength(2);
    expect(out).toContain('not measured'); // a null score is never a zero
    // A column some rows measured stays, with a dash for the rest; one no row measured is left out.
    expect(out).toContain('Rubric met');
    expect(text(EvalsSite.parse(placeholder))).not.toContain('Rubric met');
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

  it('prints the site file’s note under its section, with no badge, and the checker’s repeatability', () => {
    const site = EvalsSite.parse({
      ...SAMPLE_SITE,
      notes: { judge: 'Prompt version 1.' },
      judge: { ...SAMPLE_SITE.judge!, selfAgreement: { runs: 3, changed: { k: 7, n: 91, rate: 0.077, range: [0.038, 0.15] }, verdictCounted: 'majority of three' } },
      blindReaders: { ...SAMPLE_SITE.blindReaders!, judgeCaught: { k: 11, n: 14, rate: 0.79, range: [0.52, 0.92] }, judgeFalseAlarms: { k: 7, n: 77, rate: 0.09, range: [0.045, 0.18] } },
    });
    const html = renderToStaticMarkup(<EvalsReport site={site} />);
    expect(html).toContain('data-note="judge"');
    expect(html.match(/data-note=/g)).toHaveLength(1);
    expect(html).not.toContain('Provisional');
    const out = text(site);
    expect(out).toContain('Prompt version 1.');
    expect(out).toMatch(/changed its verdict on 7 of 91/);
    expect(out).toContain('majority of three');
    expect(out).toMatch(/flagged 11 of 14/);
    expect(out).toMatch(/wrongly flagged 7 of 77/);
  });
});

describe('named-study search origins', () => {
  it('says where the improvement\'s finds came from, when the site file reports it', () => {
    const site = { ...SAMPLE_SITE, retrieval: { ...SAMPLE_SITE.retrieval!, onOrigins: { found: 20, plan: 9, followUp: 4, onlyOrdinary: 7 } } };
    const out = text(site).replace(/\s+/g, ' ');
    expect(out).toContain('Of the 20 key studies the pipeline with named-study search found, 9 came back from a search by a name the plan gave, 4 from a search by a name the first sources gave, and 7 only from ordinary searches. A study can come back from more than one kind of search, so these need not add up.');
  });
});

describe('evals figures as the 1fd9b59 build writes them', () => {
  it('formats money and points the way the notes beside them do', async () => {
    const { pts, usd } = await import('@/lib/evals-format');
    expect(usd(0.1563)).toBe('$0.156'); // their cost, as the outside note states it
    expect(usd(0.0579)).toBe('$0.058');
    expect(usd(0.0054)).toBe('$0.0054');
    expect(usd(37.77)).toBe('$37.77');
    expect(pts(-0.01)).toBe('−1 pt');
    expect(pts(0.22)).toBe('+22 pts');
  });
});

describe('the evaluation\'s own spend', () => {
  it('is dated when the site file dates it, and the date does not shift with the reader\'s time zone', () => {
    const dated = text({ ...SAMPLE_SITE, cost: { ...SAMPLE_SITE.cost, spentAsOf: '2026-12-12' } }).replace(/\s+/g, ' ');
    expect(dated).toContain('As of 12 Dec 2026, this evaluation had spent');
    const undated = text({ ...SAMPLE_SITE, cost: { ...SAMPLE_SITE.cost, spentAsOf: undefined } }).replace(/\s+/g, ' ');
    expect(undated).toContain('This evaluation run spent');
  });
});
