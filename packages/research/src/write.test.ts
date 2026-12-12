import { Source, type NamedStudy, type WrittenSentence } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { readerLanguage, trialAcronym, trialFlags } from './check.ts';
import { buildReport, checkReport, markCited, ONE_ROW_NOTE, renderMarkdown, SECOND_HAND_NOTE } from './render.ts';
import { WRITER_SYSTEM, WRITER_SYSTEM_DESIGN_RULE } from './write-prompts.ts';
import { layOut, problemsOf, REPORT_HEADINGS, searchedFor, sourceWordProblems, tierOf, without, writerInput, type WriterOutput } from './write.ts';
import { writerPrompt } from './write-prompts.ts';
import { checkSentences } from './check.ts';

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

const cell = (text = '', passageIds: string[] = []) => ({ text, passageIds });
const answer = (over: Partial<WriterOutput> = {}): WriterOutput => ({
  headline: { text: 'Dapagliflozin reduced the primary outcome in DELIVER (hazard ratio 0.82).', passageIds: ['P3'] },
  answer: [{ text: 'The effect was an 18% reduction.', passageIds: ['P4'] }],
  studies: [
    { study: 'DELIVER', sourceId: 'S1', designPopulation: cell('Model text'), intervention: cell('Model text'), primary: cell('512 of 3131 (16.4%) vs 610 of 3132 (19.5%); HR 0.82', ['P3']), secondary: cell() },
    { study: 'Other trial', sourceId: 'S3', designPopulation: cell('A trial', ['P5']), intervention: cell(), primary: cell('HR 0.82', ['P4']), secondary: cell() },
  ],
  evidence: [{ subheading: 'Across trials', sentences: [{ text: 'A review reports the same result.', passageIds: ['P4'] }] }],
  safety: [],
  limits: [{ subheading: 'Mortality', sentences: [{ text: 'Mortality remains uncertain.', passageIds: ['P5'] }] }],
  ...over,
});

describe('tierOf', () => {
  it('uses the source\'s own tier when set, else the item-20a rule', () => {
    expect(tierOf(registry)).toBe('registry_record');
    expect(tierOf(ownPaper)).toBe('trial_linked_paper');
    expect(tierOf(review)).toBe('journal_paper');
    expect(tierOf({ ...review, tier: 'web' })).toBe('web');
  });
});

describe('writerInput trim order', () => {
  it('keeps a trial\'s linked paper before other sources when the input must be cut', () => {
    const long = (from: number, n: number) => Array.from({ length: n }, (_, i): [string, string] => [`P${from + i}`, 'x'.repeat(1_400)]);
    const reviewSource = source('S7', long(100, 80));
    const linkedPaper = source('S8', long(200, 8), { trialNctId: 'NCT03619213' });
    const { passageIds } = writerInput('q', [], [reviewSource, linkedPaper]);
    const num = (id: string) => Number(id.slice(1));
    expect(passageIds.filter((id) => num(id) >= 200)).toHaveLength(8);
    expect(passageIds.filter((id) => num(id) < 200).length).toBeLessThan(80);
  });

  it('keeps a found named study\'s sources whole next, its paper before a web page, within their share of the input', () => {
    const long = (from: number, n: number) => Array.from({ length: n }, (_, i): [string, string] => [`P${from + i}`, 'x'.repeat(1_400)]);
    const num = (id: string) => Number(id.slice(1));
    const others = Array.from({ length: 10 }, (_, k) => source(`S${20 + k}`, long(1000 + 100 * k, 10)));
    const studyPaper = source('S8', long(200, 10));
    const studyPage = { ...source('S9', long(300, 30)), family: 'web' as const };
    const study = (status: NamedStudy['status']): NamedStudy => ({ name: 'CoDEX', origin: 'follow_up', namedIn: [], status, searchIds: ['search-2-00'], sourceIds: ['S9', 'S8'] });
    const all = [...others, studyPaper, studyPage];
    const before = writerInput('q', [], all).passageIds;
    const after = writerInput('q', [], all, [study('found_not_cited')]).passageIds;
    const paper = (ids: string[]) => ids.filter((id) => num(id) >= 200 && num(id) < 300).length;
    const page = (ids: string[]) => ids.filter((id) => num(id) >= 300 && num(id) < 1000).length;
    // Without the names, every source's first passages come first and the study's later ones are cut. With them, its
    // paper is whole, and its web page fills only the rest of the share: 30% of 90,000 characters is 19 passages.
    expect(paper(before)).toBeLessThan(10);
    expect(paper(after)).toBe(10);
    expect(page(after)).toBeGreaterThanOrEqual(9);
    expect(page(after)).toBeLessThan(15);
    expect(writerInput('q', [], all, [study('not_found')]).passageIds).toEqual(before);
  });

  it('puts a study\'s own reports first in the share, then sources that only name a study, papers before web pages', () => {
    const long = (from: number, n: number) => Array.from({ length: n }, (_, i): [string, string] => [`P${from + i}`, 'x'.repeat(1_400)]);
    const num = (id: string) => Number(id.slice(1));
    const count = (ids: string[], lo: number) => ids.filter((id) => num(id) >= lo && num(id) < lo + 100).length;
    const others = Array.from({ length: 10 }, (_, k) => source(`S${20 + k}`, long(1000 + 100 * k, 10)));
    const study = (over: Partial<NamedStudy>): NamedStudy => ({ name: 'ALPHA-HF', origin: 'plan', namedIn: [], status: 'not_found', searchIds: ['search-1-00'], sourceIds: [], ...over });
    // An own report that is a web page still comes before a related paper: 15 of the share's 19 passages.
    const ownPage = { ...source('S9', long(300, 15)), family: 'web' as const };
    const relatedPaper = source('S10', long(400, 10));
    const ids = writerInput('q', [], [...others, ownPage, relatedPaper], [study({ status: 'found_not_cited', sourceIds: ['S9'], relatedSourceIds: ['S10'] })]).passageIds;
    expect(count(ids, 300)).toBe(15);
    // A related paper before a related web page, and a not-found study's related sources count too.
    const ownPaper = source('S8', long(200, 10));
    const relatedPage = { ...source('S11', long(500, 30)), family: 'web' as const };
    const ids2 = writerInput('q', [], [...others, ownPaper, relatedPage, relatedPaper], [
      study({ status: 'found_cited', sourceIds: ['S8'] }),
      study({ name: 'BETA-HF', relatedSourceIds: ['S11', 'S10'] }),
    ]).passageIds;
    expect(count(ids2, 200)).toBe(10);
    expect(count(ids2, 400)).toBeGreaterThanOrEqual(9);
    expect(count(ids2, 500)).toBeLessThan(count(ids2, 400));
  });
});

describe('layOut', () => {
  const laid = layOut(answer(), sources);

  it('fixes the headings and puts headline, table, evidence, safety and limits in their sections', () => {
    expect(laid.headings).toEqual([...REPORT_HEADINGS]);
    expect(laid.sentences[0]).toMatchObject({ section: 0, paragraph: 0 });
    expect(laid.sentences.filter((s) => s.section === 1).every((s) => /^(DELIVER|Other trial), /.test(s.text))).toBe(true);
    expect(laid.subheadings).toEqual({ '2.0': 'Across trials', '4.0': 'Mortality' });
  });

  it('fills design and intervention of a trial row from its registry record, citing the passages that hold them', () => {
    const row = laid.table[0]!;
    expect(row.nctId).toBe('NCT03619213');
    expect(row.ownSourceIds.sort()).toEqual(['S1', 'S2']);
    expect(row.cells.designPopulation).toEqual({ text: 'Phase 3, 6,263 enrolled; Heart Failure With Preserved Ejection Fraction', passageIds: ['P1'], byCode: true });
    expect(row.cells.intervention).toEqual({ text: 'Dapagliflozin vs Placebo', passageIds: ['P2'], byCode: true });
    expect(laid.table[1]!.nctId).toBeUndefined();
  });

  it('passes the checks: code cells hold their numbers, and an empty cell is no sentence', () => {
    const check = checkSentences(laid.sentences, sources.flatMap((s) => s.passages));
    expect(check.ok).toBe(true);
    expect(check.numbersNotFound).toEqual([]);
    expect(laid.sentences.some((s) => /Key secondary/.test(s.text))).toBe(false);
  });

  it('checks a row\'s study name once, against every passage the row cites, not in each cell', () => {
    const named = answer();
    named.studies[1] = { ...named.studies[1]!, study: 'TRIAL-58 (2019)', designPopulation: cell('A trial', ['P5']), primary: cell('HR 0.82', ['P4']) };
    const l = layOut(named, sources);
    const check = checkReport({ sentences: l.sentences, sources, table: l.table, tableSection: 1 });
    // Neither 58 nor 2019 is in P4 or P5: one flag each, on the row's first cell, not one per cell.
    expect(check.numbersNotFound.map((n) => [n.number, n.sentence])).toEqual([
      ['58', 'TRIAL-58 (2019)'],
      ['2019', 'TRIAL-58 (2019)'],
    ]);
    const vouched = { ...review, passages: [...review.passages, { id: 'P6', sourceId: 'S3', order: 2, text: 'TRIAL-58 reported in 2019.' }] };
    named.studies[1] = { ...named.studies[1]!, secondary: cell('Fewer deaths', ['P6']) };
    const l2 = layOut(named, [registry, ownPaper, vouched]);
    expect(checkReport({ sentences: l2.sentences, sources: [registry, ownPaper, vouched], table: l2.table, tableSection: 1 }).numbersNotFound).toEqual([]);
  });

  it('without() leaves a sentence out and empties a cell', () => {
    const cellIndex = [...laid.cellAt.entries()].find(([, at]) => at.row === 1 && at.column === 'primary')![0];
    const out = without(laid, new Set([0, cellIndex]));
    expect(out.sentences).toHaveLength(laid.sentences.length - 2);
    expect(out.table[1]!.cells.primary).toEqual({ text: '', passageIds: [] });
    expect([...out.cellAt.values()]).not.toContainEqual({ row: 1, column: 'primary' });
  });
});

describe('the re-ask', () => {
  it('quotes each faulty sentence, and asks once for every fault together', () => {
    const bad = layOut(
      answer({
        answer: [{ text: 'The passages give no outcome figures for this trial.', passageIds: ['P4'] }],
        evidence: [{ subheading: '', sentences: [{ text: 'No citation here.', passageIds: [] }] }],
      }),
      sources,
    );
    const problems = problemsOf(true, bad, checkSentences(bad.sentences, sources.flatMap((s) => s.passages)));
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^"No citation here\." cites no passage/);
    expect(problems[1]).toMatch(/^"The passages give no outcome figures for this trial\." speaks of "The passages"/);
  });

  it('with numbers in the re-ask switched on, quotes a number no cited passage holds, once per sentence', () => {
    const bad = layOut(answer({ answer: [{ text: 'The effect was a 25% and 31% reduction.', passageIds: ['P4'] }] }), sources);
    const check = checkReport({ sentences: bad.sentences, sources, table: bad.table, tableSection: 1 });
    expect(problemsOf(true, bad, check)).toEqual([]);
    expect(problemsOf(true, bad, check, true)).toEqual([
      '"The effect was a 25% and 31% reduction." gives 25 and 31, which none of its cited passages (P4) holds. Cite the passage that holds them, or leave them out.',
    ]);
  });

  it('readerLanguage: our machinery, not the science', () => {
    expect(readerLanguage('The confidence interval is cut off in the source.')).toBe('is cut off');
    expect(readerLanguage('No passage reports a test.')).toBe('No passage');
    expect(readerLanguage('Cells at passage 5 were used, with a cut-off of 2 Å.')).toBeUndefined();
    expect(readerLanguage('Cytochrome P450 3A4 metabolises it.')).toBeUndefined();
  });
});

describe('the rendered report', () => {
  const laid = layOut(answer(), sources);
  const md = renderMarkdown({ ...laid, sources, table: laid.table, tableSection: 1, boldFirst: true });

  it('opens with the headline in bold, then the answer', () => {
    expect(md).toMatch(/^\*\*Dapagliflozin reduced the primary outcome in DELIVER \(hazard ratio 0\.82\) \[P3\]\(https:\/\/example\.org\/S2\)\.\*\*\n\nThe effect/);
  });

  it('renders the key studies as a table, code cells cited, empty cells said plainly', () => {
    expect(md).toContain('## Key studies\n\n| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |');
    expect(md).toContain('| DELIVER | Phase 3, 6,263 enrolled; Heart Failure With Preserved Ejection Fraction [P1](https://example.org/S1) | Dapagliflozin vs Placebo [P2](https://example.org/S1) |');
    expect(md).toContain('not reported in the sources');
  });

  it('marks a trial\'s result taken from outside its own paper or record, and only then', () => {
    expect(md).not.toContain('†');
    const second = answer();
    second.studies[0]!.primary = cell('HR 0.82', ['P4']);
    const l2 = layOut(second, sources);
    const md2 = renderMarkdown({ ...l2, sources, table: l2.table, tableSection: 1 });
    expect(md2).toContain('HR 0.82 † [P4](https://example.org/S3)');
    expect(md2).toContain(SECOND_HAND_NOTE);
  });

  it('gives subheadings and the fixed section headings', () => {
    expect(md).toContain('## The evidence\n\n### Across trials\n\nA review');
    expect(md).toContain('## Where the studies differ, and their stated limits\n\n### Mortality');
    expect(md).not.toContain('## Safety');
  });

  it('labels the columns in a trial\'s words only when a row is a trial code can tell', () => {
    const l = layOut(answer(), sources);
    const noTrial = l.table.map((r) => ({ ...r, nctId: undefined, ownSourceIds: [] }));
    const out = renderMarkdown({ ...l, sources, table: noTrial, tableSection: 1 });
    expect(out).toContain('| Study | Setup or sample | What was compared | Main result | Other result |');
    expect(md).toContain('| Study | Design and population | Intervention or comparison | Primary result | Key secondary result |');
  });

  it('names the arms when every arm gets the same drug, and keeps an arm name that holds a comma whole', () => {
    const dose = (labels: string) => ({
      ...registry,
      passages: [registry.passages[0]!, { id: 'P2', text: `Interventions:\n- DRUG Dexamethasone (arms: ${labels})` }],
      card: { ...registry.card, interventions: [{ type: 'DRUG', name: 'Dexamethasone', armGroupLabels: labels }] },
    }) as typeof registry;
    const cellFor = (labels: string) => layOut(answer(), [dose(labels), ownPaper, review]).table[0]!.cells.intervention.text;
    expect(cellFor('Dexamethasone 12 mg, Dexamethasone 6 mg')).toBe('Dexamethasone 12 mg vs Dexamethasone 6 mg');
    expect(cellFor('Placebo, then open-label drug')).toBe('Dexamethasone');
    expect(layOut(answer(), sources).table[0]!.cells.intervention.text).toBe('Dapagliflozin vs Placebo');
  });

  it('shows one study as a one-row table, with a line saying other sources are in the evidence section', () => {
    const one = answer();
    one.studies = one.studies.slice(0, 1);
    const l = layOut(one, sources);
    const out = renderMarkdown({ ...l, sources, table: l.table, tableSection: 1 });
    expect(out).toMatch(/\| Study \|[^\n]*\n[^\n]*\n\| DELIVER \| [^\n]*512 of 3131/);
    expect(out).toContain(ONE_ROW_NOTE);
    const two = renderMarkdown({ ...layOut(answer(), sources), sources, tableSection: 1 });
    expect(two).not.toContain(ONE_ROW_NOTE);
  });
});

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

describe('what a sentence says about its sources', () => {
  const meta = source('S20', [['P50', 'A meta-analysis of 10 randomised trials found HR 0.69.']]); // dated 2022
  const plain = source('S21', [['P51', 'Hospitalisation fell, HR 0.75.']]);
  const all = [meta, plain];
  const check = (text: string, passageIds: string[]) => {
    const laid = layOut(answer({ headline: { text, passageIds }, answer: [], studies: [], evidence: [], safety: [], limits: [] }), all);
    return { laid, result: sourceWordProblems(laid, all, checkReport({ sentences: laid.sentences, sources: all, question: 'q' })) };
  };

  it('passes a year that is the cited source\'s trusted year and a kind word its passage gives', () => {
    const { result } = check('A 2022 meta-analysis of 10 randomised trials found HR 0.69.', ['P50']);
    expect(result.years.size + result.kinds.size).toBe(0);
  });

  it('asks again about a guessed year and an unbacked kind word, and never accepts peer-reviewed', () => {
    const { laid, result } = check('A 2021 peer-reviewed meta-analysis found HR 0.75.', ['P51']);
    expect([...result.years.values()]).toEqual([['2021']]);
    expect([...result.kinds.values()]).toEqual([['meta-analysis', 'peer-reviewed']]);
    const problems = problemsOf(true, laid, checkReport({ sentences: laid.sentences, sources: all, question: 'q' }), false, all).join('\n');
    expect(problems).toContain('gives the year 2021');
    expect(problems).toContain('never call a source peer-reviewed');
  });

  it('leaves alone a data year, "not peer reviewed" and a title written with a non-breaking hyphen', () => {
    const titled = source('S22', [['P52', 'Pooled HR 0.80 from 2019 to 2024.']], { title: 'SGLT2 inhibitors in heart failure: A meta\u2011analysis.' });
    const pre = source('S23', [['P53', 'Conductivity was 3.6 mS cm-1.']], { card: { kind: 'preprint', publicationDate: '2026-01-01' } as Source['card'] });
    const set = [titled, pre];
    const laid = layOut(
      answer({
        headline: { text: 'A meta-analysis reports HR 0.80 for patients treated in 2023.', passageIds: ['P52'] },
        answer: [{ text: 'A preprint, not peer reviewed, reports 3.6 mS cm-1.', passageIds: ['P53'] }],
        studies: [], evidence: [], safety: [], limits: [],
      }),
      set,
    );
    const result = sourceWordProblems(laid, set, checkReport({ sentences: laid.sentences, sources: set, question: 'q' }));
    expect(result.years.size + result.kinds.size).toBe(0);
  });
});

describe('studiesSearchedFor, the named studies the writer is told about', () => {
  const study = (name: string, status: NamedStudy['status'], sourceIds: string[]): NamedStudy => ({ name, origin: 'plan', namedIn: [], status, searchIds: ['search-1-01'], sourceIds });
  it('passes only studies found, with only the sources the writer holds, and nothing when no named search ran', () => {
    const named = [study('DELIVER', 'found_not_cited', ['S1', 'S9']), study('EMPEROR', 'not_found', []), study('SOLOIST', 'found_cited', ['S9']), study('X', 'not_searched', ['S1'])];
    expect(searchedFor(named, [{ id: 'S1' }, { id: 'S2' }])).toEqual([{ name: 'DELIVER', sourceIds: ['S1'] }]);
    expect(searchedFor(undefined, [{ id: 'S1' }])).toEqual([]);
    const prompt = (studies: { name: string; sourceIds: string[] }[]) => JSON.parse(writerPrompt({ question: 'Q?', notMentioned: [], sources: [], studiesSearchedFor: studies }));
    expect(prompt([{ name: 'DELIVER', sourceIds: ['S1'] }]).studiesSearchedFor).toEqual([{ name: 'DELIVER', sourceIds: ['S1'] }]);
    expect(prompt([])).not.toHaveProperty('studiesSearchedFor');
  });
});

describe('the design-rule arm', () => {
  it('adds the rule to the answer instructions and leaves the shipped prompt as it is', () => {
    expect(WRITER_SYSTEM_DESIGN_RULE).not.toBe(WRITER_SYSTEM);
    expect(WRITER_SYSTEM_DESIGN_RULE.replace(/ {3}When the passages hold randomised evidence[^\n]*\n/, '')).toBe(WRITER_SYSTEM);
    expect(WRITER_SYSTEM).not.toContain('When the passages hold randomised evidence');
  });
});
