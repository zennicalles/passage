import { TaskView } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import pcsk9 from '../fake-backend/fixtures/pcsk9.json';
import { citationsPerSentence, citedKinds, citedSourceCount, cleanTitle, evidenceRows, listPassageIds, reportSentences, shortDate, sourceNumbers, splitSources, trialName, trialResults } from './evidence-table';

const real = TaskView.parse(pcsk9);
const trial = (over: Record<string, unknown>) => ({ kind: 'trial' as const, nctId: 'NCT00000001', phase: 'PHASE3', ...over });

describe('evidence table facts', () => {
  it('splits the report into sentences, ignoring headings and the Sources list', () => {
    const md = '## A\n\nOne claim [P1](https://x.org). Two claims [P2](https://x.org), [P3](https://x.org).\n\n## Sources\n\nS1. [t](https://x.org) [P9](https://x.org)';
    expect(reportSentences(md)).toHaveLength(2);
    expect(citationsPerSentence(md)).toEqual([['P1'], ['P2', 'P3']]);
  });

  it('on the real PCSK9 report: each trial once, with the NEJM pages that report it under it, then papers', () => {
    const rows = evidenceRows(real);
    // FOURIER (S20) gets a row although only its NEJM page (S22) is cited; ODYSSEY's page (S24) sits under ODYSSEY.
    expect(rows.map((r) => r.source.id).sort()).toEqual(['S1', 'S2', 'S20', 'S21', 'S8', 'S9'].sort());
    expect(citedSourceCount(rows)).toBe(7);
    const odyssey = rows.find((r) => r.source.id === 'S21')!;
    expect(odyssey).toMatchObject({ name: 'ODYSSEY Outcomes', detail: 'NCT01663402', phase: 'Phase 3', size: '18,924 enrolled', status: 'Completed', results: { kind: 'posted', date: '2019-03-18' } });
    expect(odyssey.reportedIn.map((r) => r.source.id)).toEqual(['S24']);
    expect(odyssey.reportedIn[0]!.name).toBe('Alirocumab and Cardiovascular Outcomes after Acute Coronary Syndrome'); // no "| New England Journal of Medicine"
    const fourier = rows.find((r) => r.source.id === 'S20')!;
    expect(fourier).toMatchObject({ name: 'FOURIER', ownCited: false, phase: 'Phase 3' });
    expect(fourier.reportedIn.map((r) => r.source.id)).toEqual(['S22']);
    expect(rows.slice(0, 2).every((r) => r.source.card.kind === 'trial')).toBe(true);
    const papers = rows.filter((r) => r.source.card.kind === 'paper').map((r) => r.source.id);
    expect(papers).toEqual(['S9', 'S2', 'S1']); // newest first
    expect(rows.every((r) => r.citedIn >= 1 && r.passageIds.length >= 1)).toBe(true);
  });

  it('says "no results posted" only when the record shows it, counting months to the report, not to today', () => {
    const asOf = new Date('2026-12-12T00:00:00Z');
    expect(trialResults(trial({ overallStatus: 'COMPLETED', completionDate: '2024-04-30' }), asOf)).toEqual({ kind: 'none', monthsSinceCompletion: 32 });
    expect(trialResults(trial({ overallStatus: 'COMPLETED', resultsFirstPosted: '2025-01-02' }), asOf)).toEqual({ kind: 'posted', date: '2025-01-02' });
    expect(trialResults(trial({ overallStatus: 'RECRUITING', completionDate: '2030-01' }), asOf)).toEqual({ kind: 'not_due' });
    // no phase: the record may have been cut before the results field, so we cannot say
    expect(trialResults(trial({ overallStatus: 'COMPLETED', phase: undefined }), asOf)).toEqual({ kind: 'unknown' });
  });

  it('formats dates and trial names from what the registry gives', () => {
    expect(shortDate('2016-11-11')).toBe('Nov 2016');
    expect(shortDate('2030-04')).toBe('Apr 2030');
    expect(shortDate('2026')).toBe('2026');
    expect(shortDate(undefined)).toBeUndefined();
    const s20 = real.sources!.find((s) => s.id === 'S20')!;
    expect(trialName(s20)).toBe('FOURIER');
  });
});

describe('cleanTitle', () => {
  it('drops site names, a leading N/A and a title that repeats itself, and leaves real titles alone', () => {
    expect(cleanTitle('Alirocumab and Cardiovascular Outcomes after Acute Coronary Syndrome | New England Journal of Medicine'))
      .toBe('Alirocumab and Cardiovascular Outcomes after Acute Coronary Syndrome');
    expect(cleanTitle('PCSK9 inhibitors and outcomes - PMC')).toBe('PCSK9 inhibitors and outcomes');
    expect(cleanTitle('N/A: Evolocumab in practice')).toBe('Evolocumab in practice');
  });
  it('turns inline TeX into plain text, and drops a stray dollar left by a title cut short', () => {
    expect(cleanTitle('Observation in Pb$_{10-x}$Cu$_x$(PO$_4$)$_6$O-based composite')).toBe('Observation in Pb₁₀₋ₓCuₓ(PO₄)₆O-based composite');
    expect(cleanTitle('First order transition in Pb$_{10-x}$Cu$_x$(PO$_4$)$_6$O ($0.9')).toBe('First order transition in Pb₁₀₋ₓCuₓ(PO₄)₆O (0.9');
    expect(cleanTitle('Field of $10^{3}$ Oe and $T_{c,onset}$')).toBe('Field of 10³ Oe and Tc,onset');
    expect(cleanTitle('From $5 to $10 a dose')).toBe('From $5 to $10 a dose');
    expect(cleanTitle('Loss of PCSK9 function lowers LDL. Loss of PCSK9 function lowers LDL.')).toBe('Loss of PCSK9 function lowers LDL');
    expect(cleanTitle('ODYSSEY Outcomes: Evaluation of Cardiovascular Outcomes - a Phase 3 trial')).toBe('ODYSSEY Outcomes: Evaluation of Cardiovascular Outcomes - a Phase 3 trial');
  });
});

describe('sections that are not claims', () => {
  it('a "Looked for, not found" list is not counted as cited, before or after Sources', () => {
    const md = '## Finding\n\nDrug X helped [P1](https://x.org).\n\n## Looked for, not found\n\n- Trial Z: no results posted [P9](https://x.org)\n\n## Sources\n\nS1. [t](https://x.org)';
    expect(citationsPerSentence(md)).toEqual([['P1']]);
  });
});

describe('the gaps section, with its subsections', () => {
  it('skips "## Gaps in the evidence" and its level-3 subsections when counting', () => {
    const md = '## Finding\n\nDrug X helped [P1](https://x.org).\n\n## Gaps in the evidence\n\n### Completed trials with no results posted\n\n- Trial Z [P9](https://x.org)\n\n### Named studies searched for and not found\n\n- STUDY-Q\n\n## Sources\n\n1. [t](https://x.org). Cited as P1.';
    expect(citationsPerSentence(md)).toEqual([['P1']]);
  });
});

describe('Valyu placeholder values ("N/A")', () => {
  // Registry records often hold "N/A" in these fields: in one run of 20 questions, 41 trial cards had
  // resultsFirstPosted "N/A" and 29 had acronym "N/A".
  const naTrial = {
    id: 'S1', url: 'https://clinicaltrials.gov/study/NCT06741553', source: 'valyu/valyu-clinical-trials',
    title: "N/A: Prospective Cohort Study of Patients With Early Alzheimer's Disease Treated With Lecanemab",
    passages: [{ id: 'P1', sourceId: 'S1', order: 0, text: 'x' }],
    card: { kind: 'trial', nctId: 'NCT06741553', acronym: 'N/A', overallStatus: 'RECRUITING', resultsFirstPosted: 'N/A', phase: 'N/A' },
  };
  it('never reads "N/A" as a results date, an acronym or a phase', () => {
    const task = { ...real, sources: [naTrial], report: { ...real.report!, markdown: 'A claim [P1](https://x.org).\n\n## Sources\n' } } as unknown as TaskView;
    const [row] = evidenceRows(task);
    expect(row!.name).toBe("Prospective Cohort Study of Patients With Early Alzheimer's Disease Treated With Lecanemab");
    expect(row!.results?.kind).not.toBe('posted');
    expect(row!.phase).toBeUndefined();
  });
});

describe('details seen in real runs', () => {
  const src = (id: string, card: Record<string, unknown>, title = 't') => ({
    id, url: 'https://x.org', source: 's', title, passages: [{ id: `P${id.slice(1)}`, sourceId: id, order: 0, text: 'x' }], card,
  });
  it('orders trials by how much the report leans on them, then by phase', () => {
    const task = { ...real,
      sources: [src('S1', { kind: 'trial', nctId: 'NCT00000001', phase: 'PHASE4', acronym: 'SMALL' }),
        src('S2', { kind: 'trial', nctId: 'NCT00000002', phase: 'PHASE3', acronym: 'BIG' })],
      report: { ...real.report!, markdown: 'One [P1](https://x.org). Two [P2](https://x.org). Three [P2](https://x.org).\n\n## Sources\n' },
    } as unknown as TaskView;
    expect(evidenceRows(task).map((r) => r.name)).toEqual(['BIG', 'SMALL']);
  });
  it('names a group author whole and never shows an email address as an author', () => {
    const task = { ...real,
      sources: [src('S1', { kind: 'paper', authors: ['RECOVERY Collaborative Group', 'P. Horby'] }),
        src('S2', { kind: 'paper', authors: ['recoverytrial@ndph.ox.ac.uk', 'Wei Shen Lim'] })],
      report: { ...real.report!, markdown: 'One [P1](https://x.org). Two [P2](https://x.org).\n\n## Sources\n' },
    } as unknown as TaskView;
    expect(evidenceRows(task).map((r) => r.detail)).toEqual(['RECOVERY Collaborative Group et al.', 'Lim']);
  });
});

describe('the line under the title and the folded Sources list', () => {
  it('counts the cited sources by kind, most first, agreeing with the table', () => {
    const rows = evidenceRows(TaskView.parse(pcsk9));
    const kinds = citedKinds(rows);
    const total = kinds.reduce((n, k) => n + Number(k.split(' ')[0]), 0);
    expect(total).toBe(citedSourceCount(rows));
    const counts = kinds.map((k) => Number(k.split(' ')[0]));
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
  });
  it('splits the closing Sources list from the report, and leaves a report without one whole', () => {
    expect(splitSources('## Answer\n\nYes [P1](https://x.org).\n\n## Sources\n\n1. [t](https://x.org).')).toEqual({
      body: '## Answer\n\nYes [P1](https://x.org).', sources: '## Sources\n\n1. [t](https://x.org).',
    });
    expect(splitSources('## Answer\n\nYes.')).toEqual({ body: '## Answer\n\nYes.' });
  });
});

describe('source numbers from the report\'s own Sources list', () => {
  const list = [
    '## Sources',
    '',
    '1. [A trial paper](https://x.org/1). NEJM, 2021. Cited as P105, P106, P107. Linked to RECOVERY, NCT04381936.',
    '2. [A review. With a full stop in its title](https://x.org/2). PubMed, 2022. Cited as P24, P25.',
    '3. [A registry record](https://x.org/3). ClinicalTrials.gov NCT04381936, 2020. Cited as P82.',
  ].join('\n');

  it('maps each cited passage to its numbered source and finds the first source with several passages', () => {
    const n = sourceNumbers(list);
    expect(n.total).toBe(3);
    expect(n.byPassage.get('P106')).toBe(1);
    expect(n.byPassage.get('P25')).toBe(2);
    expect(n.byPassage.get('P82')).toBe(3);
    expect(n.example).toEqual({ n: 1, ids: ['P105', 'P106', 'P107'] });
  });

  it('gives no example when every source is cited by one passage, and nothing without a list', () => {
    expect(sourceNumbers('## Sources\n\n1. [x](https://x.org). Cited as P3.').example).toBeUndefined();
    expect(sourceNumbers(undefined)).toEqual({ byPassage: new Map(), total: 0, example: undefined });
  });

  it('lists passage ids in words', () => {
    expect(listPassageIds(['P24', 'P25'])).toBe('P24 and P25');
    expect(listPassageIds(['P105', 'P106', 'P107'])).toBe('P105, P106 and P107');
    expect(listPassageIds(['P1', 'P5', 'P9', 'P12', 'P20'])).toBe('P1, P5 and 3 more');
  });
});
