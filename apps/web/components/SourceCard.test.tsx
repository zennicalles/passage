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

  it('warns that a web page date may be wrong', () => {
    expect(render(byKind('web'))).toContain('may be wrong');
  });

  it('never links a source URL that is not http(s)', () => {
    const bad = { ...byKind('paper'), url: 'javascript:alert(1)' };
    expect(render(bad)).not.toContain('javascript:');
  });
});
