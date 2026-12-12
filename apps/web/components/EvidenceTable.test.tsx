import { renderToStaticMarkup } from 'react-dom/server';
import { TaskView } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import pcsk9 from '../fake-backend/examples/pcsk9.json';
import type { Source } from '@/lib/contract';
import { EvidenceTable } from './EvidenceTable';
import { SourceCard } from './SourceCard';

const real = TaskView.parse(pcsk9);
const text = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

// A completed trial with no results date, and a results paper that registers it: invented, for the rules only.
const unposted: Source = {
  id: 'S90', title: 'DEMO-1: A made-up phase 3 trial', url: 'https://example.org/demo', source: 'valyu/valyu-clinical-trials',
  passages: [{ id: 'P900', sourceId: 'S90', order: 0, text: 'Demo passage.' }],
  card: { kind: 'trial', nctId: 'NCT09999999', phase: 'PHASE3', overallStatus: 'COMPLETED', completionDate: '2024-04-30', enrollmentCount: 1200, enrollmentType: 'actual' },
} as Source;
const paper: Source = {
  id: 'S91', title: 'Results of DEMO-1', url: 'https://example.org/paper', source: 'web', trialNctId: 'NCT09999999',
  passages: [{ id: 'P910', sourceId: 'S91', order: 0, text: 'Demo results.' }],
  card: { kind: 'web' },
} as Source;
const demoTask = {
  ...real,
  finishedAt: '2026-12-12T00:00:00Z',
  sources: [unposted, paper],
  report: { ...real.report!, markdown: 'The trial ended [P900](https://example.org/demo). Its paper reports it [P910](https://example.org/paper).\n\n## Sources\n' },
} as TaskView;

describe('EvidenceTable', () => {
  it('lists every source the real report cites, with registry facts for the trial', () => {
    const out = text(<EvidenceTable task={real} onOpen={() => {}} />);
    expect(out).toContain('What this report rests on');
    expect(out).toContain('7 sources cited');
    expect(out).toContain('ODYSSEY Outcomes');
    expect(out).toContain('18,924');
    expect(out).toContain('Posted Mar 2019');
    expect(out).not.toMatch(/undefined|NaN/);
  });

  it('flags a completed trial with no results posted, counting months to the report, with the caveat', () => {
    const out = text(<EvidenceTable task={demoTask} onOpen={() => {}} />);
    expect(out).toContain('None posted, 32 months after it ended');
    expect(out).toContain('Valyu’s copy of the registry has no results date');
  });

  it('lists a results paper under the trial it reports, so the trial and its facts appear once', () => {
    const out = text(<EvidenceTable task={demoTask} onOpen={() => {}} />);
    expect(out).toContain('Reported in: Results of DEMO-1');
    expect(out.match(/1,200/g)).toHaveLength(1);
    expect(out).toContain('2 sources cited · 1 trial');
    expect(out).toContain('2 sentences'); // the trial row counts the paper's sentence too
  });

  it('a paper that states a trial not among the sources keeps its own row and names the trial', () => {
    const lone = { ...demoTask, sources: [paper] } as TaskView;
    const out = text(<EvidenceTable task={lone} onOpen={() => {}} />);
    expect(out).toContain('linked trial NCT09999999');
  });
});

describe('SourceCard, new fields', () => {
  const asOf = new Date('2026-12-12T00:00:00Z');
  it('says whether enrolment is actual or planned, and footnotes an unposted result', () => {
    const out = text(<SourceCard source={unposted} asOf={asOf} />);
    expect(out).toContain('1,200 (actual)');
    expect(out).toContain('None posted, 32 months after it ended');
    expect(out).toContain('may lag; check ClinicalTrials.gov');
    expect(out).not.toMatch(/breach|late/i);
  });
  it('links a source to the trial it registers', () => {
    const out = renderToStaticMarkup(<SourceCard source={paper} asOf={asOf} />);
    expect(out).toContain('https://clinicaltrials.gov/study/NCT09999999');
    expect(out).toContain('Linked trial');
  });
});

describe('trial flags in the table (contract item 20d)', () => {
  it('marks a cited trial that other sentences name without citing its record', () => {
    const flagged = { ...demoTask, report: { ...demoTask.report!, trialFlags: [
      { sentence: 'DEMO-1 changed practice.', sentenceIndex: 2, nctId: 'NCT09999999', passageIds: [] },
      { sentence: 'DEMO-1 was large.', sentenceIndex: 3, nctId: 'NCT09999999', passageIds: [] },
    ] } } as TaskView;
    expect(text(<EvidenceTable task={flagged} onOpen={() => {}} />)).toContain('⚠ Named in 2 sentences that cite neither its record nor a paper linked to it');
    expect(text(<EvidenceTable task={demoTask} onOpen={() => {}} />)).not.toContain('⚠ Named in');
  });
});

describe('placeholder values on the card', () => {
  it('shows no "N/A" from Valyu as if it were a value', () => {
    const na = { ...unposted, card: { ...unposted.card, acronym: 'N/A', resultsFirstPosted: 'N/A' } } as Source;
    const out = text(<SourceCard source={na} asOf={new Date('2026-12-12T00:00:00Z')} />);
    expect(out).not.toContain('N/A');
    expect(out).not.toMatch(/Results posted/i);
  });
});
