import { Source, type NamedStudy, type WrittenSentence } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { trialAcronym, trialFlags } from './check.ts';
import { buildReport, markCited } from './render.ts';

function source(id: string, passages: [string, string][], extra: Partial<Source> = {}): Source {
  return Source.parse({
    id,
    url: `https://example.org/${id}`,
    title: `Title of ${id}`,
    links: [{ url: `https://example.org/${id}`, source: 'valyu/valyu-pubmed' }],
    source: 'valyu/valyu-pubmed',
    family: 'papers',
    valyuId: id,
    publicationDate: '2022-08-27',
    metadata: {},
    card: { kind: 'paper', publicationDate: '2022-08-27' },
    passages: passages.map(([pid, text], order) => ({ id: pid, sourceId: id, order, text })),
    foundBy: ['search-1-00'],
    ...extra,
  });
}

const registry = source(
  'S1',
  [
    ['P1', 'Acronym: DELIVER\nRegistry ID: NCT03619213\nStatus: COMPLETED\nPhase: PHASE3\nEnrollment: 6263 actual\nConditions: Heart Failure With Preserved Ejection Fraction'],
    ['P2', 'Interventions:\n- DRUG Dapagliflozin (arms: Dapagliflozin)\n- DRUG Placebo (arms: Placebo)'],
  ],
  {
    source: 'valyu/valyu-clinical-trials',
    family: 'trials',
    card: {
      kind: 'trial',
      nctId: 'NCT03619213',
      acronym: 'DELIVER',
      phase: 'PHASE3',
      overallStatus: 'COMPLETED',
      enrollmentCount: 6263,
      enrollmentType: 'actual',
      conditions: 'Heart Failure With Preserved Ejection Fraction',
      resultsFirstPosted: '2023-07-11',
      interventions: [
        { type: 'DRUG', name: 'Dapagliflozin' },
        { type: 'DRUG', name: 'Placebo' },
      ],
    },
  },
);
const ownPaper = source('S2', [['P3', 'The primary outcome occurred in 512 of 3131 patients (16.4%) and 610 of 3132 (19.5%); hazard ratio 0.82.']], {
  trialNctId: 'NCT03619213',
});
const review = source('S3', [['P4', 'In DELIVER, dapagliflozin reduced the primary outcome by 18% (HR 0.82).'], ['P5', 'Two trials disagreed on mortality.']]);
const sources = [registry, ownPaper, review];

describe('trialFlags: a registry record or a paper linked to it', () => {
  const s = (text: string, passageIds: string[]): WrittenSentence => ({ text, passageIds, section: 0, paragraph: 0 });

  it('flags a sentence naming a held trial that cites neither its record nor a linked paper', () => {
    const flags = trialFlags(
      [
        s('DELIVER reduced the primary outcome by 18%.', ['P4']),
        s('DELIVER enrolled 6,263 adults.', ['P1']),
        s('In DELIVER the hazard ratio was 0.82.', ['P3']),
        s('A DELIVER-like cohort was studied.', ['P4']),
        s('Registry NCT03619213 lists the trial.', ['P5']),
      ],
      sources,
    );
    expect(flags.map((f) => [f.sentenceIndex, f.nctId])).toEqual([
      [0, 'NCT03619213'],
      [4, 'NCT03619213'],
    ]);
  });

  it('counts a name inside a longer held name as the longer one, and needs the acronym\'s own capitals', () => {
    const ole = source('S9', [['P9', 'Acronym: FOURIER OLE']], { source: 'valyu/valyu-clinical-trials', family: 'trials', card: { kind: 'trial', nctId: 'NCT02867813', acronym: 'FOURIER OLE' } });
    const parent = source('S8', [['P8', 'Acronym: FOURIER']], { source: 'valyu/valyu-clinical-trials', family: 'trials', card: { kind: 'trial', nctId: 'NCT01764633', acronym: 'FOURIER' } });
    const flags = trialFlags([s('In FOURIER-OLE, events fell.', ['P9']), s('The deliver date was set.', ['P4'])], [...sources, ole, parent]);
    expect(flags).toEqual([]);
    expect(trialAcronym('Imatinib')).toBeUndefined();
    expect(trialAcronym('LEADER®')).toBe('LEADER');
    expect(trialAcronym('SUSTAIN™ 6')).toBe('SUSTAIN 6');
  });
});

describe('named studies', () => {
  const study = (name: string, status: NamedStudy['status'], sourceIds: string[]): NamedStudy => ({ name, origin: 'plan', namedIn: [], status, searchIds: [], sourceIds });

  it('marks a found study cited when the report cites one of its sources, and leaves the rest', () => {
    const marked = markCited(
      [study('DELIVER', 'found_not_cited', ['S1', 'S2']), study('EMPEROR', 'found_not_cited', ['S3']), study('GHOST', 'not_found', [])],
      [{ text: 'x', passageIds: ['P3'], section: 0, paragraph: 0 }],
      sources,
    );
    expect(marked.map((m) => m.status)).toEqual(['found_cited', 'found_not_cited', 'not_found']);
  });

  it('is stored on the report by buildReport', () => {
    const { report } = buildReport({
      headings: [''],
      sentences: [{ text: 'DELIVER cut events [P4].', passageIds: ['P4'], section: 0, paragraph: 0 }],
      sources,
      namedStudies: [study('DELIVER', 'found_not_cited', ['S1'])],
    });
    expect(report.namedStudies?.[0]?.status).toBe('found_not_cited');
    expect(report.trialFlags?.[0]?.nctId).toBe('NCT03619213');
  });
});
