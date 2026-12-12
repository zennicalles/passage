// Every card kind renders from its fields, and a field the source did not give reads "not provided".
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SOURCES } from '../fake-backend/fixtures.ts';
import type { Source } from '@/lib/contract';
import { SourceCard } from './SourceCard';

const render = (s: Source) => renderToStaticMarkup(<SourceCard source={s} />);
const byKind = (kind: string) => SOURCES.find((s) => s.card.kind === kind && !('incomplete' in s.card))!;

describe('SourceCard', () => {
  it.each(['paper', 'preprint', 'trial', 'patent', 'drug_label', 'web', 'other'])('renders a %s card', (kind) => {
    const out = render(byKind(kind));
    expect(out).toContain(`data-kind="${kind}"`);
    expect(out).toContain('Open source');
  });

  it('labels a preprint as not peer reviewed', () => {
    expect(render(byKind('preprint'))).toContain('not peer reviewed');
  });

  it('shows a trial in registry terms, with a ClinicalTrials.gov link', () => {
    const out = render(byKind('trial'));
    expect(out).toContain('Phase 3');
    expect(out).toContain('Completed');
    expect(out).toContain('https://clinicaltrials.gov/study/NCT09990001');
    expect(out).toContain('Drug X 10 mg, once daily'); // arm labels kept whole, commas and all
  });

  it('says plainly when a trial record was cut short, and marks missing fields', () => {
    const cut = SOURCES.find((s) => s.card.kind === 'trial' && 'incomplete' in s.card)!;
    const out = render(cut);
    expect(out).toContain('cut short');
    expect(out).toContain('not provided');
    expect(out).not.toContain('No results posted');
  });

  it('says a patent is granted or an application from its kind code', () => {
    expect(render(byKind('patent'))).toContain('Granted (B2)');
  });

  it('does not show a web page date the source marked unreliable', () => {
    const web = byKind('web');
    const out = render(web);
    expect(out).toContain('not known reliably');
    if (web.card.kind === 'web' && web.card.pageDate) expect(out).not.toContain(web.card.pageDate);
  });

  it('never links a source URL that is not http(s)', () => {
    const bad = { ...byKind('paper'), url: 'javascript:alert(1)' };
    expect(render(bad)).not.toContain('javascript:');
  });
});

describe('SourceCard on real sources (parsed from saved Valyu responses)', async () => {
  const { Source } = await import('@research-service/shared');
  const { default: otherKinds } = await import('../fake-backend/examples/other-kinds.json');
  const { default: pcsk9 } = await import('../fake-backend/examples/pcsk9.json');
  const real = [...(otherKinds as unknown[]), ...(pcsk9 as { sources: unknown[] }).sources].map((s) => Source.parse(s));

  it.each(real.map((s) => [`${s.card.kind}: ${s.title.slice(0, 50)}`, s] as const))('renders %s cleanly', (_name, source) => {
    const out = render(source);
    expect(out).toContain(`data-kind="${source.card.kind}"`);
    expect(out).not.toMatch(/undefined|NaN|\[object Object\]/);
  });
});

describe('"Published in" shows only what the title does not already say', () => {
  it('drops a citation that repeats the title, keeps a journal name', async () => {
    const { publishedIn } = await import('./SourceCard');
    const title = 'Effect of dexamethasone dose on outcomes in acute COVID-19 disease';
    expect(publishedIn('Snow et al. (2023). Effect of dexamethasone dose on outcomes in acute COVID-19 disease: A meta-analysis.https://doi.org/10.1016/j.jinf.2023.09.008', title)).toBeUndefined();
    expect(publishedIn('Journal of Infection', title)).toBe('Journal of Infection');
  });
});
