// The evidence details beside a report: tier, named studies, newest evidence, trial flags and the code checks are
// shown when present and absent when not.
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskView } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import pcsk9 from '../fake-backend/examples/pcsk9.json';
import { REPORT, SEARCHES, SOURCES } from '../fake-backend/fixtures';
import type { Source } from '@/lib/contract';
import { tierLabel } from '@/lib/evidence';
import { trialNamesByNct } from '@/lib/evidence-table';
import { CodeChecks, codeCheckSummary } from './CodeChecks';
import { NamedStudies } from './NamedStudies';

const real = TaskView.parse(pcsk9);
const text = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const withFake = { ...real, sources: SOURCES, report: REPORT, progress: { ...real.progress, searches: SEARCHES } } as TaskView;

describe('evidence details on the page', () => {
  it('names the tier in words, never claiming a linked paper is the trial\'s own', () => {
    const base = { id: 'S1', title: 't', url: 'https://x.org', source: 's', passages: [] };
    expect(tierLabel({ ...base, tier: 'trial_linked_paper', trialNctId: 'NCT01234567', card: { kind: 'paper' } } as unknown as Source)).toBe('Paper linked to NCT01234567');
    expect(tierLabel({ ...base, tier: 'web', trialNctId: 'NCT01234567', card: { kind: 'web' } } as unknown as Source)).toBe('Web page, reports NCT01234567');
    expect(tierLabel({ ...base, tier: 'trial_linked_paper', trialNctId: 'NCT01234567', card: { kind: 'paper' } } as unknown as Source, true)).toBe('Listed in a trial record');
    expect(tierLabel({ ...base, card: { kind: 'trial' } } as unknown as Source)).toBe('Clinical trial'); // no tier: the kind
  });

  it('lists each named study with what became of it, and the reason a study was not searched', () => {
    const out = text(<NamedStudies task={withFake} onPassage={() => {}} />);
    expect(out).toContain('Studies it set out to find (4)');
    expect(out).toContain('TRIAL-X Found and cited');
    expect(out).toContain('LONG-X Own report not held');
    expect(out).toContain('expected paper: Long-term outcomes of drug X in condition Z');
    expect(out).toContain('EXTEND-Z Not searched: skipped near the cost cap');
  });

  it('explains the planning step\'s names only when one of them was not found', () => {
    const plan = REPORT.namedStudies!.map((st) => (st.name === 'LONG-X' ? { ...st, origin: 'plan' as const } : st));
    const followUp = REPORT.namedStudies!.map((st) => (st.status === 'not_found' ? { ...st, origin: 'follow_up' as const } : st));
    const note = 'names studies from what the model already knows, before any search';
    expect(text(<NamedStudies task={{ ...withFake, report: { ...REPORT, namedStudies: plan } } as TaskView} />)).toContain(note);
    expect(text(<NamedStudies task={{ ...withFake, report: { ...REPORT, namedStudies: followUp } } as TaskView} />)).not.toContain(note);
  });

  it('lists what was found writing about a study apart from its own report, each opening its passage', () => {
    const studies = REPORT.namedStudies!.map((st) => (st.name === 'LONG-X' ? { ...st, relatedSourceIds: ['S2'] } : st));
    const task = { ...withFake, report: { ...REPORT, namedStudies: studies } } as TaskView;
    const html = renderToStaticMarkup(<NamedStudies task={task} onPassage={() => {}} />);
    expect(html.match(/data-related-sources/g)).toHaveLength(1);
    const out = text(<NamedStudies task={task} onPassage={() => {}} />);
    expect(out).toContain('LONG-X Own report not held');
    expect(out).toContain('Found writing about it, not its own report: Longer follow-up of drug X: a preprint');
    expect(renderToStaticMarkup(<NamedStudies task={withFake} onPassage={() => {}} />)).not.toContain('data-related-sources');
  });

  it('shows nothing for a report without the new fields', () => {
    expect(renderToStaticMarkup(<NamedStudies task={real} onPassage={() => {}} />)).toBe('');
    expect(renderToStaticMarkup(<CodeChecks report={real.report!} onPassage={() => {}} />)).not.toContain('data-trial-flags');
  });

  it('lists a sentence that names a trial without citing its record or a linked paper', () => {
    const report = { ...REPORT, trialFlags: [{ sentence: 'TRIAL-X changed practice.', sentenceIndex: 3, nctId: 'NCT09990001', passageIds: ['P7'] }] };
    const out = text(<CodeChecks report={report} onPassage={() => {}} />);
    expect(out).toContain('1 sentence names a trial but cites neither its registry record nor a paper linked to it');
    expect(out).toContain('TRIAL-X changed practice.');
    expect(out).toContain('NCT09990001');
    const named = text(<CodeChecks report={report} onPassage={() => {}} trialNames={new Map([['NCT09990001', 'TRIAL-X']])} />);
    expect(named).toContain('— names TRIAL-X, NCT09990001 ; cites');
  });
});

describe('the writer fallback', () => {
  it('says so in Checked by code only when the report was rewritten short', () => {
    const real = TaskView.parse(pcsk9);
    const plain = renderToStaticMarkup(<CodeChecks report={real.report!} onPassage={() => {}} />);
    expect(plain).not.toContain('data-writer-fallback');
    const short = renderToStaticMarkup(<CodeChecks report={{ ...real.report!, writerFallback: 'effort_low' }} onPassage={() => {}} />);
    expect(short).toContain('a shorter rewrite written with less reasoning time');
    const first = renderToStaticMarkup(<CodeChecks report={{ ...real.report!, writerFallback: 'first_answer' }} onPassage={() => {}} />);
    expect(first).toContain('the rewrite could not be used, so this is the first answer with its flags');
    expect(first).not.toContain('shorter rewrite');
  });
});

describe('the one-line result of the code checks, shown on its fold', () => {
  it('says all is well only when nothing is flagged, and names each kind of flag otherwise', () => {
    const real = TaskView.parse(pcsk9).report!;
    const clean = { ...real, numbersNotFound: [], trialFlags: [], citationCheck: { cited: 12, resolved: 12 } };
    expect(codeCheckSummary(clean)).toEqual({ ok: true, text: 'All 12 citations the model wrote point to a stored passage, and every number appears in a passage it cites' });
    const flagged = codeCheckSummary({ ...clean, citationCheck: { cited: 12, resolved: 11 }, numbersNotFound: [{ sentence: 's', sentenceIndex: 0, number: '3.8%', passageIds: ['P1'] }] });
    expect(flagged.ok).toBe(false);
    expect(flagged.text).toBe('1 citation points to no stored passage; 1 number not found in the cited passage');
  });
});

describe('a paper linked to a trial names the trial', () => {
  const paper = { id: 'S28', title: 'Retatrutide, a Triple Hormone Receptor Agonist, for Treatment of Obesity', url: 'https://x.org', source: 's', passages: [], tier: 'trial_linked_paper', trialNctId: 'NCT05929066', card: { kind: 'paper' } } as unknown as Source;
  const record = { id: 'S9', title: 'TRIUMPH-1: A Study of Retatrutide', url: 'https://x.org', source: 's', passages: [], tier: 'registry_record', card: { kind: 'trial', nctId: 'NCT05929066', acronym: 'TRIUMPH-1' } } as unknown as Source;
  it('by name and number when the task holds the trial record, by number alone when it does not', () => {
    const names = trialNamesByNct([paper, record]);
    expect(names.get('NCT05929066')).toBe('TRIUMPH-1');
    expect(tierLabel(paper, false, names.get('NCT05929066'))).toBe('Paper linked to TRIUMPH-1, NCT05929066');
    expect(tierLabel(paper)).toBe('Paper linked to NCT05929066');
    expect(tierLabel(paper, true, 'TRIUMPH-1')).toBe('Listed in a trial record');
  });
});
