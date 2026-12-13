import { Report, Source, type NamedStudy, type WrittenSentence } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { checkSentences, numbersIn } from './check.ts';
import { asOfLine, buildReport, cleanTitle, markdownUrl, PLAN_NAMES_NOTE, REGISTRY_NO_RESULTS_NOTE, renderMarkdown, shownName, sourcesTitle, trialRecordName } from './render.ts';
import { selectSources } from './select.ts';
import { searchesFor } from './test-support/fixtures.ts';

function source(id: string, url: string, title: string, passages: [string, string][], extra: Partial<Source> = {}): Source {
  return Source.parse({
    id,
    url,
    title,
    links: [{ url, source: 'valyu/valyu-pubmed' }],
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

const S1 = source('S1', 'https://pubmed.ncbi.nlm.nih.gov/36027570', 'Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction', [
  ['P1', 'Over a median of 2.3 years, the primary outcome occurred in 512 of 3131 patients (16.4%) in the dapagliflozin group and in 610 of 3132 patients (19.5%) in the placebo group (hazard ratio, 0.82; 95% CI, 0.73 to 0.92; P<0.001).'],
  ['P2', 'A total of 6263 patients were randomized.'],
]);
const S2 = source(
  'S2',
  'https://www.thelancet.com/journals/lancet/article/PIIS0140-6736(22)01429-5/fulltext',
  'Empagliflozin [EMPEROR] pooled analysis',
  [['P3', 'In the pooled analysis of 9718 patients, empagliflozin reduced the risk of cardiovascular death or hospitalisation for heart failure.']],
);
const sources = [S1, S2];

const sentence = (text: string, passageIds: string[], section = 0, paragraph = 0): WrittenSentence => ({ text, passageIds, section, paragraph });

describe('renderMarkdown', () => {
  const md = renderMarkdown({
    headings: ['Main findings', 'Pooled evidence'],
    sources,
    sentences: [
      sentence('Dapagliflozin lowered the primary outcome (hazard ratio 0.82; 95% CI 0.73 to 0.92) [P1].', ['P1']),
      sentence('The trial randomized 6263 patients.', ['P2']),
      sentence('A pooled analysis of 9718 patients pointed the same way [P3, P1].', ['P3', 'P1'], 1, 0),
      sentence('Results held across ejection fractions.', ['P1'], 1, 1),
    ],
  });

  it('turns each citation into a link before the full stop', () => {
    expect(md).toContain('0.73 to 0.92) [P1](https://pubmed.ncbi.nlm.nih.gov/36027570).');
    expect(md).toContain('The trial randomized 6263 patients [P2](https://pubmed.ncbi.nlm.nih.gov/36027570).');
  });

  it('gives one link per passage in a multi-citation, and escapes brackets in URLs', () => {
    expect(md).toContain(
      'pointed the same way [P3](https://www.thelancet.com/journals/lancet/article/PIIS0140-6736%2822%2901429-5/fulltext), [P1](https://pubmed.ncbi.nlm.nih.gov/36027570).',
    );
  });

  it('writes headings and paragraph breaks', () => {
    expect(md).toMatch(/^## Main findings\n\nDapagliflozin/);
    expect(md).toContain('\n\n## Pooled evidence\n\nA pooled analysis');
    expect(md).toContain('[P1](https://pubmed.ncbi.nlm.nih.gov/36027570).\n\nResults held');
  });

  it('ends with a numbered Sources list of the cited sources, in the order first cited, titles escaped', () => {
    const list = md.slice(md.indexOf('## Sources'));
    expect(list).toBe(
      '## Sources\n\n' +
        '1. [Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction](https://pubmed.ncbi.nlm.nih.gov/36027570). PubMed, 2022. Cited as P1, P2.\n' +
        '2. [Empagliflozin \\[EMPEROR\\] pooled analysis](https://www.thelancet.com/journals/lancet/article/PIIS0140-6736%2822%2901429-5/fulltext). PubMed, 2022. Cited as P3.\n',
    );
  });

  it('never shows a study name cut mid-word: a name that may have been clipped ends at a whole word, with an ellipsis', () => {
    expect(shownName('Superconductor Pb10–xCux(PO4)6O showing levitation at room temperature and atmos')).toBe('Superconductor Pb10–xCux(PO4)6O showing levitation at room temperature and…');
    expect(shownName('DELIVER')).toBe('DELIVER');
    expect(shownName('x'.repeat(90))).toBe(`${'x'.repeat(80)}…`);
  });

  it('shows each paper once in the Sources list, its title decoded and without leading punctuation', () => {
    const a = source('S50', 'https://pubmed.ncbi.nlm.nih.gov/50', ': Phonon bands in &quot;LK-99&quot;', [['P50', 'Flat bands.']], { doi: '10.1/abc' });
    const b = source('S51', 'https://arxiv.org/abs/51', 'Phonon bands in "LK-99"', [['P51', 'Flat bands again.']], { doi: 'https://doi.org/10.1/ABC' });
    const c = source('S52', 'https://pubmed.ncbi.nlm.nih.gov/52', 'Same title', [['P52', 'One.']]);
    const d = source('S53', 'https://example.org/53', 'Same title', [['P53', 'Two.']]);
    const out = renderMarkdown({ headings: [''], sources: [a, b, c, d], sentences: [sentence('Flat.', ['P50']), sentence('Again.', ['P51']), sentence('One.', ['P52']), sentence('Two.', ['P53'])] });
    const list = out.slice(out.indexOf('## Sources'));
    expect(list).toContain('1. [Phonon bands in "LK-99"](https://pubmed.ncbi.nlm.nih.gov/50). PubMed, 2022. Cited as P50, P51.\n');
    expect(list).toContain('2. [Same title](https://pubmed.ncbi.nlm.nih.gov/52). PubMed, 2022. Cited as P52, P53.\n');
    expect(list).not.toMatch(/^3\. /m);
    expect(sourcesTitle('&amp;&#39;x&#x41;')).toBe("&'xA");
    const t = 'Dexamethasone for Inpatients With COVID-19 in a National Cohort';
    expect(sourcesTitle(`${t} ${t} ${t}`)).toBe(t);
    expect(sourcesTitle('Findings from N3C Effectiveness of dexamethasone: The N3C data repository')).toBe('Findings from N3C Effectiveness of dexamethasone: The N3C data repository');
    expect(sourcesTitle('Phase 3 phase 3')).toBe('Phase 3 phase 3');
  });

  it('numbers sources by first citation, not by their ids', () => {
    const out = renderMarkdown({ headings: [''], sources, sentences: [sentence('Pooled first.', ['P3']), sentence('Then the trial.', ['P1'])] });
    expect(out).toMatch(/1\. \[Empagliflozin[^\n]*\n2\. \[Dapagliflozin/);
  });

  it('cleans site names and "N/A:" from titles, as the web app does', () => {
    expect(cleanTitle('Alirocumab and Cardiovascular Outcomes after Acute Coronary Syndrome | New England Journal of Medicine')).toBe(
      'Alirocumab and Cardiovascular Outcomes after Acute Coronary Syndrome',
    );
    expect(cleanTitle('PCSK9 inhibitors and outcomes - PMC')).toBe('PCSK9 inhibitors and outcomes');
    expect(cleanTitle('N/A: Evolocumab in practice')).toBe('Evolocumab in practice');
    expect(cleanTitle('Loss of PCSK9 function lowers LDL. Loss of PCSK9 function lowers LDL.')).toBe('Loss of PCSK9 function lowers LDL');
    expect(cleanTitle('ODYSSEY Outcomes: Evaluation of Cardiovascular Outcomes - a Phase 3 trial')).toBe(
      'ODYSSEY Outcomes: Evaluation of Cardiovascular Outcomes - a Phase 3 trial',
    );
  });

  it('names a PubMed page found on the web as PubMed, with its year; other web pages get no year', () => {
    const web = (id: string, url: string, domain: string, pid: string) =>
      source(id, url, `A long page title for ${id} | Some Journal`, [[pid, 'Text.']], {
        source: 'web',
        family: 'web',
        card: { kind: 'web', domain, pageDate: '2024-02-01', pageDateUnreliable: true },
        publicationDate: '2024-02-01',
      });
    const out = renderMarkdown({
      headings: [''],
      sources: [web('S8', 'https://pubmed.ncbi.nlm.nih.gov/37989136/', 'pubmed.ncbi.nlm.nih.gov', 'P8'), web('S9', 'https://www.nejm.org/doi/x', 'nejm.org', 'P9')],
      sentences: [sentence('One.', ['P8']), sentence('Two.', ['P9'])],
    });
    expect(out).toContain('1. [A long page title for S8](https://pubmed.ncbi.nlm.nih.gov/37989136/). PubMed, 2024.');
    expect(out).toContain('2. [A long page title for S9](https://www.nejm.org/doi/x). nejm.org.');
  });

  it('does not double a title\'s own full stop', () => {
    const dotted = { ...S1, title: 'Sequence variations in PCSK9, low LDL, and protection against coronary heart disease.' };
    const out = renderMarkdown({ headings: [''], sources: [dotted], sentences: [sentence('One.', ['P1'])] });
    expect(out).toContain('[Sequence variations in PCSK9, low LDL, and protection against coronary heart disease](https://pubmed.ncbi.nlm.nih.gov/36027570). PubMed');
  });

  it('leaves out an uncited source and a citation to a passage we do not hold', () => {
    const out = renderMarkdown({ headings: [''], sources, sentences: [sentence('Only one.', ['P2', 'P99'])] });
    expect(out).toContain('Only one [P2](https://pubmed.ncbi.nlm.nih.gov/36027570).');
    expect(out).not.toContain('P99');
    expect(out).not.toContain('S2.');
    expect(out).not.toContain('## \n');
  });

  const trial = (id: string, pid: string, card: Omit<Extract<Source['card'], { kind: 'trial' }>, 'kind'>, type = 'INTERVENTIONAL') =>
    source(id, `https://clinicaltrials.gov/study/${card.nctId}`, `${card.acronym ?? 'N/A'}: A registry title`, [[pid, `Registry ID: x\nStatus: COMPLETED\nStudy type: ${type}`]], {
      source: 'valyu/valyu-clinical-trials',
      family: 'trials',
      publicationDate: '2017-01-30',
      card: { kind: 'trial', ...card },
    });
  const searchedAt = '2026-12-12T03:00:00.000Z';
  const noResults = trial('S20', 'P20', { nctId: 'NCT04197635', acronym: 'DAPA-VO2', phase: 'PHASE4', overallStatus: 'COMPLETED', enrollmentCount: 74, enrollmentType: 'actual', completionDate: '2021-08-14' });
  const big = trial('S23', 'P23', { nctId: 'NCT04000000', acronym: 'BIGTRIAL', phase: 'PHASE3', overallStatus: 'COMPLETED', enrollmentCount: 45456, enrollmentType: 'actual', completionDate: '2024-03' });
  const unnamed = trial('S21', 'P21', { nctId: 'NCT05043740', acronym: 'N/A', overallStatus: 'UNKNOWN', enrollmentCount: 1360, enrollmentType: 'estimated', resultsFirstPosted: 'N/A' });
  const recruiting = trial('S24', 'P24', { nctId: 'NCT06000000', acronym: 'NEWONE', overallStatus: 'RECRUITING', completionDate: '2028-01' });
  const observational = trial('S25', 'P25', { nctId: 'NCT05500000', acronym: 'EMULATE', overallStatus: 'COMPLETED', enrollmentCount: 90000, completionDate: '2023-01' }, 'OBSERVATIONAL');
  const withResults = trial('S22', 'P22', { nctId: 'NCT03619213', acronym: 'DELIVER', phase: 'PHASE3', resultsFirstPosted: '2023-07-11' });

  it('ends a linked paper\'s or a reporting page\'s Sources line with the trial, named as the page names it', () => {
    const named = trial('S30', 'P30', { nctId: 'NCT05929066', acronym: 'None' });
    named.title = 'TRIUMPH-1: A Study of Retatrutide in Participants Who Have Obesity';
    const paper = source('S31', 'https://pubmed.ncbi.nlm.nih.gov/1', 'Retatrutide, a Triple Hormone Receptor Agonist, for Treatment of Obesity', [['P31', 'Weight fell.']], { tier: 'trial_linked_paper', trialNctId: 'NCT05929066' });
    const page = source('S32', 'https://example.org/news', 'Retatrutide results', [['P32', 'Weight fell.']], { tier: 'web', trialNctId: 'NCT05929066' });
    const orphan = source('S33', 'https://pubmed.ncbi.nlm.nih.gov/2', 'Another paper', [['P33', 'Weight fell.']], { tier: 'trial_linked_paper', trialNctId: 'NCT01111111' });
    const out = renderMarkdown({ headings: [''], sources: [named, paper, page, orphan], sentences: [sentence('Weight fell.', ['P31', 'P32', 'P33'])] });
    expect(out).toContain('Cited as P31. Linked to TRIUMPH-1, NCT05929066.\n');
    expect(out).toContain('Cited as P32. Reports TRIUMPH-1, NCT05929066.\n');
    expect(out).toContain('Cited as P33. Linked to NCT01111111.\n');
    expect(trialRecordName(trial('S34', 'P34', { nctId: 'NCT01179048', acronym: ' LEADER ' }))).toBe('LEADER');
  });

  it('lists completed interventional trials with no results posted under "Gaps in the evidence", biggest first, the rest as a count', () => {
    const out = renderMarkdown({ headings: [''], sources: [...sources, noResults, unnamed, big, recruiting, observational, withResults], sentences: [sentence('One.', ['P1'])], searchedAt });
    const section = out.slice(out.indexOf('## Gaps in the evidence'), out.indexOf('## Sources'));
    expect(section).toBe(
      `## Gaps in the evidence\n\n### Registry records with no results posted\n\n${REGISTRY_NO_RESULTS_NOTE}\n\n` +
        '- BIGTRIAL (NCT04000000): phase 3, 45,456 enrolled, completed March 2024, no results posted on the registry 33 months later [P23](https://clinicaltrials.gov/study/NCT04000000).\n' +
        '- DAPA-VO2 (NCT04197635): phase 4, 74 enrolled, completed August 2021, no results posted on the registry 63 months later [P20](https://clinicaltrials.gov/study/NCT04197635).\n\n' +
        '3 other registry records found have no results posted either: not yet completed, observational, or of unstated type.\n\n',
    );
    expect(out.indexOf('## Gaps in the evidence')).toBeGreaterThan(out.indexOf('One'));
  });

  it('says when another held source names a trial with no posted results: its NCT id anywhere, its acronym in a title, or as the registry writes it in a passage', () => {
    const byNct = source('S50', 'https://pubmed.ncbi.nlm.nih.gov/50', 'Dose comparison review', [['P50', 'Background.'], ['P51', 'One trial (NCT04000000) is ongoing.']], { tier: 'journal_paper' });
    const byTitle = source('S52', 'https://example.org/52', 'Design of the DAPA-VO2 trial', [['P52', 'Methods.']], { tier: 'web' });
    const ordinary = source('S53', 'https://pubmed.ncbi.nlm.nih.gov/53', 'Recovery after illness', [['P53', 'Patients wrote bigtrial notes and Dapa-vo2 tallies.']], { tier: 'journal_paper' });
    const named = renderMarkdown({ headings: [''], sources: [...sources, noResults, big, byNct, byTitle], sentences: [sentence('One.', ['P1'])], searchedAt });
    expect(named).toContain('no results posted on the registry 33 months later [P23](https://clinicaltrials.gov/study/NCT04000000); a held source names it: [P51](https://pubmed.ncbi.nlm.nih.gov/50).');
    expect(named).toContain('no results posted on the registry 63 months later [P20](https://clinicaltrials.gov/study/NCT04197635); a held source names it: [P52](https://example.org/52).');
    const plain = renderMarkdown({ headings: [''], sources: [...sources, noResults, big, ordinary], sentences: [sentence('One.', ['P1'])], searchedAt });
    expect(plain).not.toContain('a held source names it');
    expect(plain).not.toContain('a paper stating');
  });

  it('says by code when a completed trial with no posted results has its own paper held: cited, or held and not cited', () => {
    const paper = source('S40', 'https://pubmed.ncbi.nlm.nih.gov/40', 'Higher vs lower dose dexamethasone', [['P40', 'Days alive 22.0 vs 20.5.']], { tier: 'trial_linked_paper', trialNctId: 'NCT04197635' });
    const bigPaper = source('S41', 'https://pubmed.ncbi.nlm.nih.gov/41', 'Big trial results', [['P41', 'Event rates fell.']], { tier: 'trial_linked_paper', trialNctId: 'NCT04000000' });
    const out = renderMarkdown({ headings: [''], sources: [...sources, noResults, big, unnamed, paper, bigPaper], sentences: [sentence('One.', ['P1']), sentence('Days alive rose.', ['P40'])], searchedAt });
    const section = out.slice(out.indexOf('## Gaps in the evidence'), out.indexOf('## Sources'));
    expect(section).toContain('### Completed trials with a paper but no results posted to the registry\n\n' +
      '- BIGTRIAL (NCT04000000): phase 3, 45,456 enrolled, completed March 2024, a paper stating its registration number is held but not cited; no results posted to the registry [P23](https://clinicaltrials.gov/study/NCT04000000).\n' +
      '- DAPA-VO2 (NCT04197635): phase 4, 74 enrolled, completed August 2021, a paper stating its registration number is cited (P40); no results posted to the registry [P20](https://clinicaltrials.gov/study/NCT04197635).');
    expect(section).not.toContain('### Registry records with no results posted\n');
    expect(section).not.toContain('months later');
  });

  it('lists named studies whose own report is not held under their own subheading, after the trials, with the note on the plan', () => {
    const study = (name: string, status: 'not_found' | 'found_not_cited' | 'not_searched', searchIds: string[], title?: string) => ({
      name, origin: 'plan' as const, namedIn: [], status, searchIds, sourceIds: [], ...(title ? { title } : {}),
    });
    const out = renderMarkdown({
      headings: [''],
      sources: [...sources, noResults],
      sentences: [sentence('One.', ['P1'])],
      searchedAt,
      namedStudies: [study('EMPEROR-Preserved', 'not_found', ['search-1-02', 'search-1-03'], 'Empagliflozin in Heart Failure with a Preserved Ejection Fraction'), study('DELIVER', 'found_not_cited', ['search-1-04']), study('PRESERVED-HF', 'not_searched', [])],
    });
    const section = out.slice(out.indexOf('## Gaps in the evidence'), out.indexOf('## Sources'));
    expect(section).toContain(`### Registry records with no results posted\n\n${REGISTRY_NO_RESULTS_NOTE}\n\n- DAPA-VO2`);
    expect(section).toContain(`### Named studies whose own report was not found\n\n${PLAN_NAMES_NOTE}\n\n- EMPEROR-Preserved ("Empagliflozin in Heart Failure with a Preserved Ejection Fraction"): expected by the plan; its own report is not among the sources held (2 searches by name).`);
    expect(section.indexOf('### Completed')).toBeLessThan(section.indexOf('### Named'));
    expect(section).not.toMatch(/DELIVER|PRESERVED-HF/);
  });

  it('says where each name came from, how many searches by name ran or failed, and how many held sources name it in their title', () => {
    const study = (name: string, over: Partial<NamedStudy> = {}): NamedStudy => ({
      name, origin: 'plan', namedIn: [], status: 'not_found', searchIds: ['search-1-02', 'search-1-03'], sourceIds: [], ...over,
    });
    const out = renderMarkdown({
      headings: [''],
      sources,
      sentences: [sentence('One.', ['P1'])],
      searchedAt,
      searches: [
        { id: 'search-1-02', family: 'papers', status: 'done' },
        { id: 'search-1-03', family: 'trials', status: 'failed' },
        { id: 'search-2-00', family: 'papers', status: 'empty' },
      ],
      namedStudies: [
        study('ALPHA-HF', { relatedSourceIds: ['S1', 'S2'] }),
        study('BETA-HF', { relatedSourceIds: ['S2'], namedIn: ['P1'] }),
        study('GAMMA-HF', { origin: 'follow_up', namedIn: ['P1'], searchIds: ['search-2-00'] }),
      ],
    });
    const section = out.slice(out.indexOf('## Gaps in the evidence'), out.indexOf('## Sources'));
    expect(section).toContain(`${PLAN_NAMES_NOTE}\n\n` +
      '- ALPHA-HF: expected by the plan; its own report is not among the sources held (1 search by name; 1 search failed); 2 held sources name it in their title.\n' +
      '- BETA-HF: expected by the plan, also named in [P1](https://pubmed.ncbi.nlm.nih.gov/36027570); its own report is not among the sources held (1 search by name; 1 search failed); 1 held source names it in their title.\n' +
      '- GAMMA-HF: named in [P1](https://pubmed.ncbi.nlm.nih.gov/36027570); its own report is not among the sources held (1 search by name).');
    // Only follow-up names: the note about the plan is left out.
    const onlyFollowUp = renderMarkdown({ headings: [''], sources, sentences: [sentence('One.', ['P1'])], searchedAt, namedStudies: [study('GAMMA-HF', { origin: 'follow_up', namedIn: ['P1'] })] });
    expect(onlyFollowUp).toContain('### Named studies whose own report was not found\n\n- GAMMA-HF: named in');
    expect(onlyFollowUp).not.toContain(PLAN_NAMES_NOTE);
  });

  it('leaves the gaps section out when no completed trial lacks results and no named study went unfound', () => {
    const out = renderMarkdown({ headings: [''], sources: [...sources, withResults, recruiting], sentences: [sentence('One.', ['P1'])], searchedAt });
    expect(out).not.toContain('Gaps in the evidence');
  });

  it('writes an "as of" line from the searches and the trusted dates, before the lists', () => {
    const newer = { ...S2, publicationDate: '2026-11-17', card: { kind: 'paper' as const, publicationDate: '2026-11-17' } };
    const out = renderMarkdown({
      headings: [''],
      sources: [S1, newer, noResults],
      sentences: [sentence('One.', ['P1'])],
      searches: [
        { family: 'papers', status: 'done' },
        { family: 'trials', status: 'done' },
        { family: 'web', status: 'failed' },
      ],
      searchedAt: '2026-12-12T03:00:00.000Z',
    });
    expect(out).toContain(
      '*Searched on 12 December 2026: 3 searches of PubMed, ClinicalTrials.gov and the web (1 failed). The newest source cited is from August 2022; the newest found, November 2026.*',
    );
    expect(out.indexOf('*Searched')).toBeLessThan(out.indexOf('## Gaps in the evidence'));
    expect(asOfLine(undefined, [], sources)).toBeUndefined();
    const compounds = renderMarkdown({ headings: [''], sources, sentences: [sentence('One.', ['P1'])], searchedAt: '2026-12-12T03:00:00.000Z',
      searches: [{ family: 'papers', status: 'done' }, { family: 'compounds', status: 'done' }, { family: 'web', status: 'done' }] });
    expect(compounds).toContain('3 searches of PubMed, ChEMBL, PubChem and the web.');
    expect(renderMarkdown({ headings: [''], sources, sentences: [sentence('One.', ['P1'])], searches: [{ family: 'papers', status: 'done' }] })).not.toContain('Searched');
  });

  it('stores the same facts as report.asOf, in the shape the page reads', () => {
    const { report } = buildReport({
      headings: [''],
      sources: [S1, noResults],
      sentences: [sentence('One.', ['P1'])],
      searches: [
        { family: 'papers', status: 'done' },
        { family: 'web', status: 'failed' },
      ],
      searchedAt: '2026-12-12T03:00:00.000Z',
      dateRange: { from: '2020-01-01' },
    });
    expect(report.asOf).toEqual({
      searchedAt: '2026-12-12T03:00:00.000Z',
      searches: 2,
      failedSearches: 1,
      datasets: ['valyu/valyu-pubmed', 'web'],
      newestEvidence: '2022-08-27',
      dateRange: { from: '2020-01-01' },
    });
    expect(() => Report.parse(report)).not.toThrow();
    expect(report.markdown).toContain('*Searched on 12 December 2026: 2 searches of PubMed and the web, limited to work published from 1 January 2020 (1 failed).');
  });

  it('markdownUrl encodes only what breaks a Markdown link', () => {
    expect(markdownUrl('https://a.org/x (1)/<y>?q=a%20b')).toBe('https://a.org/x%20%281%29/%3Cy%3E?q=a%20b');
  });
});

describe('checkSentences', () => {
  const passages = sources.flatMap((s) => s.passages);

  it('passes correct sentences', () => {
    const r = checkSentences(
      [
        sentence('The primary outcome occurred in 16.4% with dapagliflozin and 19.5% with placebo [P1].', ['P1']),
        sentence('In all, 6,263 patients took part [P2].', ['P2']),
        sentence('SGLT2 inhibitors such as empagliflozin helped in 9718 patients [P3].', ['P3']),
      ],
      passages,
    );
    expect(r).toEqual({ ok: true, issues: [], numbersNotFound: [], citationCheck: { cited: 3, resolved: 3 }, oneSourceConflicts: [] });
  });

  it('flags a disagreement set between two parties that cites one source, and only that', () => {
    const r = checkSentences(
      [
        sentence('One trial found a benefit, whereas another found none, so the evidence conflicts [P1].', ['P1']),
        sentence('Trials have disagreed on this outcome [P1].', ['P1']),
        sentence('One trial found a benefit; another found none, so the evidence conflicts [P1, P3].', ['P1', 'P3']),
      ],
      passages,
    );
    // P1 is S1's, P3 is S2's: the third sentence cites both sides.
    expect(r.oneSourceConflicts).toEqual([{ sentenceIndex: 0, sourceId: 'S1' }]);
    expect(r.ok).toBe(true);
  });

  it('flags a missing citation and an unknown passage id', () => {
    const r = checkSentences([sentence('No citation here.', []), sentence('Invented [P42].', ['P42'])], passages);
    expect(r.ok).toBe(false);
    expect(r.issues).toEqual([
      { sentenceIndex: 0, kind: 'no_citation' },
      { sentenceIndex: 1, kind: 'unknown_passage', passageId: 'P42' },
    ]);
    expect(r.citationCheck).toEqual({ cited: 1, resolved: 0 });
  });

  it('flags a changed figure and a swapped citation, in the agreed shape', () => {
    const r = checkSentences(
      [
        sentence('The hazard ratio was 0.83 [P1].', ['P1']),
        sentence('A total of 6263 patients were randomized [P3].', ['P3']),
      ],
      passages,
    );
    expect(r.ok).toBe(true);
    expect(r.numbersNotFound).toEqual([
      { sentence: 'The hazard ratio was 0.83.', sentenceIndex: 0, number: '0.83', passageIds: ['P1'] },
      { sentence: 'A total of 6263 patients were randomized.', sentenceIndex: 1, number: '6263', passageIds: ['P3'] },
    ]);
  });

  it('reads ids from the text too, and does not count a citation twice', () => {
    const r = checkSentences([sentence('Both agree [P1, P3].', ['P1'])], passages);
    expect(r.citationCheck).toEqual({ cited: 2, resolved: 2 });
  });

  it('numbersIn: thousands separators, decimals, and digits inside names', () => {
    expect(numbersIn('17,604 adults; HR 0.80; SGLT2, PCSK9 and HbA1c; GLP-1; 95% CI 0.72-0.90; 95 events')).toEqual([
      '17604',
      '0.80',
      '1',
      '0.72',
      '0.90',
      '95',
    ]);
  });

  // False alarms found on the full tuning set (12 Dec): 5 of 30 flags, three patterns.
  const flagged = (text: string, passage: string) => checkSentences([sentence(text, ['P1'])], [p('P1', 'S1', passage)]).numbersNotFound.map((n) => n.number);
  it('reads a unit\'s exponent and a formula\'s count as no figure', () => {
    expect(flagged('Conductivity was about 10 mS cm-1 in FA0.8Cs0.2Pb(I0.8Br0.2)3 films [P1].', 'Conductivity of about 10 mS cm⁻¹ was measured.')).toEqual([]);
    expect(flagged('Segregation was 5 times slower in FA0.8Cs0.2Pb(I0.8Br0.2)3.', 'Segregation was 5 times slower.')).toEqual([]);
  });
  it('lets a passage vouch for a number glued to a word or a year carrying a footnote mark', () => {
    expect(flagged('The trial ran for 80 weeks [P1].', 'Duration80 weeksBaseline weight 111 kg')).toEqual([]);
    expect(flagged('Coverage was last this low in 2006 [P1].', 'MCV1 dropped to 78·9%, levels not seen since 2006.8 These disruptions')).toEqual([]);
    expect(flagged('The dose was 2006.8 mg [P1].', 'levels not seen since 2006.8 These disruptions')).toEqual([]);
  });

  // Where a flagged number stands instead (12 Dec): another passage of a cited source, with the same neighbour.
  const twoPassages = () => [
    p('P1', 'S1', 'Semaglutide lowered the risk of the primary end point.'),
    p('P2', 'S1', 'A total of 10 studies with 23 852 patients were included (hazard ratio, 0.80; 95% CI, 0.72 to 0.90).'),
    p('P3', 'S2', 'Figure 10 shows 10 trials.'),
  ];
  const flags = (text: string) => checkSentences([sentence(text, ['P1'])], twoPassages()).numbersNotFound.map(({ number, foundIn, name }) => ({ number, foundIn, name }));
  it('points a flagged number to the passage of the same source that holds it beside the same word', () => {
    expect(flags('A meta-analysis of 10 studies gave a hazard ratio of 0.80 (95% CI 0.72 to 0.90) [P1].')).toEqual([
      { number: '10', foundIn: 'P2', name: undefined },
      { number: '0.80', foundIn: 'P2', name: undefined },
      { number: '0.72', foundIn: 'P2', name: undefined },
      { number: '0.90', foundIn: 'P2', name: undefined },
    ]);
  });
  it('gives no pointer for a bare number, another neighbour or another source', () => {
    expect(flags('The review counted 10 [P1].')[0]!.foundIn).toBeUndefined();
    expect(flags('There were 10 deaths [P1].')[0]!.foundIn).toBeUndefined();
    expect(flags('There were 10 trials [P1].')[0]!.foundIn).toBeUndefined();
  });
  it('names the trial whose number no cited passage or title gives, and reads CI and Week as no name', () => {
    expect(flags('In TRIUMPH-3, the change at Week 80 was 9 points (CI 4 to 12) [P1].')).toEqual([
      { number: '3', foundIn: undefined, name: 'TRIUMPH-3' },
      { number: '80', foundIn: undefined, name: undefined },
      { number: '9', foundIn: undefined, name: undefined },
      { number: '4', foundIn: undefined, name: undefined },
      { number: '12', foundIn: undefined, name: undefined },
    ]);
  });

  // False alarms found by replaying the harness-comparison runs (12 Dec): 77 of 174 flags.
  it('reads a middle-dot decimal as a decimal, in passage and sentence alike', () => {
    const lancet = [p('P1', 'S1', 'Mean bodyweight change was −11·5%, −13·9% and −15·3% versus −2·6% with placebo.')];
    expect(checkSentences([sentence('Weight fell 11.5%, 13.9% and 15.3% against 2.6% [P1].', ['P1'])], lancet).numbersNotFound).toEqual([]);
    expect(checkSentences([sentence('Weight fell 11.6% [P1].', ['P1'])], lancet).numbersNotFound.map((n) => n.number)).toEqual(['11.6']);
  });

  it('takes the 95 of "95% CI" and the 1 of "includes 1" as conventions, not results', () => {
    const plain = [p('P1', 'S1', 'HR 0.72 (0.66-0.79); OR 0.94 (0.84-1.04).')];
    const r = checkSentences(
      [
        sentence('The hazard ratio was 0.72 (95% CI 0.66 to 0.79) [P1].', ['P1']),
        sentence('The odds ratio of 0.94 has an interval that includes 1 [P1].', ['P1']),
        sentence('Its confidence interval excluding 1 [P1].', ['P1']),
      ],
      plain,
    );
    expect(r.numbersNotFound).toEqual([]);
    expect(numbersIn('1 in 95 patients; 1.5 crosses 1.2')).toEqual(['1', '95', '1.5', '1.2']);
  });

  it('takes a number in a name as vouched for when a cited passage, its title or the question writes the name', () => {
    const af = [p('P1', 'S1', 'AlphaFold3 reached 76.4% on PoseBusters.'), p('P2', 'S2', 'Weight fell 20.8% at week 48.')];
    const titles = new Map([['S2', 'TRIUMPH-2: retatrutide in obesity and type 2 diabetes']]);
    const r = checkSentences(
      [
        sentence('AlphaFold 3 reached 76.4% [P1].', ['P1']),
        sentence('In TRIUMPH-2, weight fell 20.8% [P2].', ['P2']),
        sentence('In TRIUMPH-3, weight fell 20.8% [P2].', ['P2']),
        sentence('Trial 7 enrolled 76 people [P1].', ['P1']),
      ],
      af,
      new Map(),
      { titles, question: 'How accurate is AlphaFold 3?' },
    );
    expect(r.numbersNotFound.map((n) => `${n.sentenceIndex}:${n.number}`)).toEqual(['2:3', '3:7', '3:76']);
  });

  it('does not let a longer joined name vouch for a shorter one', () => {
    const r = checkSentences([sentence('Trial 12 enrolled people [P1].', ['P1'])], [p('P1', 'S1', 'Trial123 enrolled people.')]);
    expect(r.numbersNotFound.map((n) => n.number)).toEqual(['12']);
  });

  // The 8 false alarms of run 1 (12 Dec), and the one real fault, which must still be caught.
  const p = (id: string, sourceId: string, text: string) => ({ id, sourceId, order: 0, text });
  const run1 = [
    p('P1', 'S1', 'RESULTS: Thirty-two trials enrolled 77,178 participants. Twenty-eight trials reported deaths.'),
    p('P2', 'S2', 'In all, 35 135 patients were followed; among 5575,550 adults aged 45 or more.'),
    p('P3', 'S3', 'Patients with type 2 diabetes were excluded from the phase 3 programme.'),
  ];
  const years = new Map([['S1', '2026'], ['S3', '2021']]);

  it('reads number words, space-grouped thousands, odd commas, labels and the source year', () => {
    const r = checkSentences(
      [
        sentence('A 2026 meta-analysis of 32 trials with 77,178 participants found it; 28 reported deaths [P1].', ['P1']),
        sentence('35,135 patients were followed, among 5,575,550 adults [P2].', ['P2']),
        sentence('People with type 2 diabetes were left out of the phase III programme [P3].', ['P3']),
      ],
      run1,
      years,
    );
    expect(r.numbersNotFound).toEqual([]);
  });

  it('still flags a year that is not the cited source\'s own', () => {
    const r = checkSentences([sentence('The 2024 meta-analysis found this [P3].', ['P3'])], run1, years);
    expect(r.numbersNotFound.map((n) => n.number)).toEqual(['2024']);
  });

  it('numbersIn joins space-grouped thousands and leaves labels out', () => {
    expect(numbersIn('17 604 patients, type 2 diabetes, phase 3, stage 4 and 12 events')).toEqual(['17604', '12']);
  });
});

describe('buildReport on real passages (SELECT, saved searches)', () => {
  const { sources: real } = selectSources(searchesFor('c-abstracts-Q1-', 'e1-trials-Q1-'));
  const all = real.flatMap((s) => s.passages);
  const find = (needle: string) => {
    const p = all.find((x) => x.text.includes(needle));
    if (!p) throw new Error(`no passage with ${needle}`);
    return p.id;
  };
  const enrolled = find('17604');
  const hr = find('0.80');

  it('a correct hand-written report passes every check and matches the Report schema', () => {
    const { report, check } = buildReport({
      headings: ['Cardiovascular outcomes'],
      sources: real,
      sentences: [
        sentence(`SELECT enrolled 17604 adults with overweight or obesity and no diabetes [${enrolled}].`, [enrolled]),
        sentence(`Semaglutide lowered major adverse cardiovascular events, hazard ratio 0.80 [${hr}].`, [hr]),
      ],
    });
    expect(check.ok).toBe(true);
    expect(report.numbersNotFound).toEqual([]);
    expect(() => Report.parse(report)).not.toThrow();
    expect(report.markdown).toContain('## Sources');
  });

  it('a partial report carries its note', () => {
    const { report } = buildReport({ headings: [], sources: real, sentences: [sentence(`x [${hr}].`, [hr])], note: 'Stopped at 80% of the cap.' });
    expect(report.note).toBe('Stopped at 80% of the cap.');
  });
});
