// Fixture data for the fake backend. Every name, number and URL here is invented for tests:
// "Drug X", "TRIAL-X" and the example.org links are not real research.
// Replaced by the shared fixtures in packages/shared once they land.

import type { SearchRecord, Source, TaskView } from '../lib/contract.ts';

export const PLAN: NonNullable<TaskView['progress']['plan']> = [
  { id: 'q1', question: 'What do randomised trials show for drug X in condition Z?', family: 'trials' },
  { id: 'q2', question: 'What do published papers and preprints report on drug X and outcome Y?', family: 'papers' },
  { id: 'q3', question: 'Is drug X approved, and what does its label say?', family: 'drug_labels' },
];

export const SEARCHES: SearchRecord[] = [
  { id: 'search-1-01', round: 1, subQuestionId: 'q1', query: 'drug X condition Z randomised phase 3 trial',
    family: 'trials', includedSources: ['valyu/valyu-clinical-trials'], status: 'done', resultCount: 3,
    costUsd: 0.015, ms: 2100 },
  { id: 'search-1-02', round: 1, subQuestionId: 'q2', query: 'drug X outcome Y condition Z',
    family: 'papers', includedSources: ['valyu/valyu-pubmed'], status: 'done', resultCount: 5,
    costUsd: 0.0016, ms: 1400 },
  { id: 'search-1-03', round: 1, subQuestionId: 'q2', query: 'drug X outcome Y preprint',
    family: 'preprints', includedSources: ['valyu/valyu-biorxiv', 'valyu/valyu-medrxiv'], status: 'empty',
    resultCount: 0, costUsd: 0, ms: 900 },
  { id: 'search-1-04', round: 1, subQuestionId: 'q2', query: 'drug X outcome Y journal article',
    family: 'web', includedSources: ['web'], status: 'partial', resultCount: 4, costUsd: 0.0025, ms: 3900,
    warnings: [{ type: 'datasets_unavailable', message: 'One requested dataset is licensed separately and was skipped.' }] },
  { id: 'search-1-05', round: 1, subQuestionId: 'q2', query: 'drug X formulation patent',
    family: 'patents', includedSources: ['valyu/valyu-patents'], status: 'failed', costUsd: 0, ms: 30000,
    error: 'The patent search did not answer within 30 seconds, twice.' },
  { id: 'search-1-06', round: 1, subQuestionId: 'q3', query: 'drug X prescribing information',
    family: 'drug_labels', includedSources: ['valyu/valyu-drug-labels'], status: 'done', resultCount: 1,
    costUsd: 0.003, ms: 800 },
  { id: 'search-1-07', round: 1, subQuestionId: 'q3', query: 'drug X compound record',
    family: 'compounds', includedSources: ['valyu/valyu-chembl'], status: 'skipped_budget' },
  { id: 'search-2-01', round: 2, trigger: { name: 'TRIAL-X', namedIn: ['P2', 'P11'] }, subQuestionId: 'q1',
    query: 'TRIAL-X drug X trial', family: 'trials', includedSources: ['valyu/valyu-clinical-trials'],
    status: 'done', resultCount: 1, costUsd: 0.005, ms: 1800 },
];

function passages(sourceId: string, ids: string[], texts: string[]) {
  return ids.map((id, i) => ({ id, sourceId, order: i, text: texts[i] }));
}

export const SOURCES: Source[] = [
  {
    id: 'S1', url: 'https://example.org/pubmed/100001', title: 'Drug X and outcome Y in condition Z: a randomised trial',
    links: [{ url: 'https://example.org/pubmed/100001', source: 'valyu/valyu-pubmed' },
            { url: 'https://example.org/journal/drug-x-trial', source: 'web' }],
    source: 'valyu/valyu-pubmed', family: 'papers', sourceType: 'paper', valyuId: 'pmid-100001',
    publicationDate: '2024-03-14', authors: ['A. Author', 'B. Author', 'C. Author', 'D. Author'], doi: '10.0000/fixture.1',
    citation: 'Fixture Journal of Medicine. 2024;1(1):1-10.', citationCount: 42, metadata: {},
    card: { kind: 'paper', authors: ['A. Author', 'B. Author', 'C. Author', 'D. Author'],
            citation: 'Fixture Journal of Medicine. 2024;1(1):1-10.', publicationDate: '2024-03-14',
            doi: '10.0000/fixture.1', pmid: '100001', citationCount: 42 },
    passages: passages('S1', ['P1', 'P2', 'P3'], [
      'Methods. 1,200 adults with condition Z were randomly assigned to drug X or placebo and followed for 12 months.',
      'Results. Outcome Y occurred in 8.1% of patients on drug X and 11.4% on placebo (hazard ratio 0.70). The trial was registered as TRIAL-X.',
      'Adverse events leading to discontinuation were more common with drug X (6.2% vs 3.9%).',
    ]),
    foundBy: ['search-1-02', 'search-1-04'],
  },
  {
    id: 'S2', url: 'https://example.org/preprint/2025.01.01', title: 'Longer follow-up of drug X: a preprint',
    links: [{ url: 'https://example.org/preprint/2025.01.01', source: 'valyu/valyu-medrxiv' }],
    source: 'valyu/valyu-medrxiv', family: 'preprints', sourceType: 'paper', valyuId: 'medrxiv-2025.01.01',
    publicationDate: '2025-01-01', authors: ['E. Author'], doi: '10.0000/fixture.2', metadata: {},
    card: { kind: 'preprint', authors: ['E. Author'], publicationDate: '2025-01-01', doi: '10.0000/fixture.2' },
    passages: passages('S2', ['P4', 'P5'], [
      'At 36 months the difference in outcome Y between groups narrowed and was no longer statistically significant.',
      'This analysis has not been peer reviewed.',
    ]),
    foundBy: ['search-1-04'],
  },
  {
    id: 'S3', url: 'https://example.org/trials/NCT09990001', title: 'TRIAL-X: drug X versus placebo in condition Z',
    links: [{ url: 'https://example.org/trials/NCT09990001', source: 'valyu/valyu-clinical-trials' }],
    source: 'valyu/valyu-clinical-trials', family: 'trials', valyuId: 'NCT09990001', publicationDate: '2021-06-01',
    metadata: { modification_note: 'Data from ClinicalTrials.gov, reformatted by Valyu; may not reflect the registry\'s current record.' },
    card: { kind: 'trial', nctId: 'NCT09990001', acronym: 'TRIAL-X', phase: 'PHASE3', overallStatus: 'COMPLETED',
            enrollmentCount: 1200, startDate: '2021-06-01', completionDate: '2023-09-30', resultsFirstPosted: '2024-02-01',
            conditions: 'Condition Z, Condition Z, Stage 2',
            interventions: [{ type: 'DRUG', name: 'Drug X', armGroupLabels: 'Drug X 10 mg, once daily' },
                            { type: 'DRUG', name: 'Placebo', armGroupLabels: 'Placebo' }],
            primaryOutcomes: [{ measure: 'Time to first occurrence of outcome Y', timeFrame: '12 months' }],
            registryNote: 'Data from ClinicalTrials.gov, reformatted by Valyu; may not reflect the registry\'s current record.' },
    passages: passages('S3', ['P6', 'P7'], [
      'Primary outcome: time to first occurrence of outcome Y. Time frame: 12 months.',
      'Enrollment: 1200 (actual). Allocation: randomised. Masking: quadruple.',
    ]),
    foundBy: ['search-1-01', 'search-2-01'],
  },
  {
    id: 'S4', url: 'https://example.org/trials/NCT09990002', title: 'Drug X in older adults with condition Z',
    links: [{ url: 'https://example.org/trials/NCT09990002', source: 'valyu/valyu-clinical-trials' }],
    source: 'valyu/valyu-clinical-trials', family: 'trials', valyuId: 'NCT09990002', metadata: {},
    card: { kind: 'trial', nctId: 'NCT09990002', phase: 'PHASE2', overallStatus: 'RECRUITING', incomplete: true },
    passages: passages('S4', ['P8'], ['A phase 2 study of drug X in adults over 75 is recruiting; no results are posted.']),
    foundBy: ['search-1-01'],
  },
  {
    id: 'S5', url: 'https://example.org/patents/US99999999B2', title: 'Extended-release formulation of drug X',
    links: [{ url: 'https://example.org/patents/US99999999B2', source: 'valyu/valyu-patents' }],
    source: 'valyu/valyu-patents', family: 'patents', sourceType: 'report', valyuId: 'US:99999999', metadata: {},
    card: { kind: 'patent', patentNumber: '99999999', kindCode: 'B2', assignee: 'Example Pharma Inc.',
            filingDate: '2019-02-15', publishedDate: '2022-08-30', numberOfClaims: 11, ipc: 'A61K', country: 'US' },
    passages: passages('S5', ['P9'], ['Claim 1. An extended-release oral formulation comprising drug X, wherein release is sustained over 24 hours.']),
    foundBy: ['search-2-01'],
  },
  {
    id: 'S6', url: 'https://example.org/dailymed/drug-x', title: 'Drug X tablets: prescribing information',
    links: [{ url: 'https://example.org/dailymed/drug-x', source: 'valyu/valyu-drug-labels' }],
    source: 'valyu/valyu-drug-labels', family: 'drug_labels', valyuId: 'dailymed-0000-fixture', publicationDate: '2024-11-01',
    metadata: {},
    card: { kind: 'drug_label', dailymedId: 'dailymed-0000-fixture', drug: 'Drug X', labelDate: '2024-11-01' },
    passages: passages('S6', ['P10'], ['Drug X is indicated to reduce the risk of outcome Y in adults with condition Z.']),
    foundBy: ['search-1-06'],
  },
  {
    id: 'S7', url: 'https://example.org/news/drug-x', title: 'Commentary: what TRIAL-X means for patients',
    links: [{ url: 'https://example.org/news/drug-x', source: 'web' }],
    source: 'web', family: 'web', sourceType: 'website', valyuId: 'https://example.org/news/drug-x', metadata: {},
    card: { kind: 'web', domain: 'example.org', pageDate: '2026-10-08', pageDateUnreliable: true },
    passages: passages('S7', ['P11'], ['Commentators noted that TRIAL-X enrolled few patients over 75.']),
    foundBy: ['search-1-04'],
  },
  {
    id: 'S9', url: 'https://example.org/trials/NCT09990003', title: 'DOSE-X: Two doses of drug X in condition Z',
    links: [{ url: 'https://example.org/trials/NCT09990003', source: 'valyu/valyu-clinical-trials' }],
    source: 'valyu/valyu-clinical-trials', family: 'trials', valyuId: 'NCT09990003', metadata: {},
    // Completed with no results date, and the record runs past that field (phase is present): "none posted".
    card: { kind: 'trial', nctId: 'NCT09990003', acronym: 'DOSE-X', phase: 'PHASE2', overallStatus: 'COMPLETED',
            enrollmentCount: 240, enrollmentType: 'actual', completionDate: '2024-04-30' },
    passages: passages('S9', ['P13'], ['A phase 2 trial compared two doses of drug X in 240 adults with condition Z and completed in April 2024.']),
    foundBy: ['search-1-01'],
  },
  {
    id: 'S8', url: 'https://example.org/chembl/CHEMBL0000', title: 'Drug X compound record',
    links: [{ url: 'https://example.org/chembl/CHEMBL0000', source: 'valyu/valyu-chembl' }],
    source: 'valyu/valyu-chembl', family: 'compounds', valyuId: 'CHEMBL0000', metadata: {},
    card: { kind: 'other', valyuId: 'CHEMBL0000', reason: 'no_card' },
    passages: passages('S8', ['P12'], ['Compound record for drug X: small molecule, oral.']),
    foundBy: [],
  },
];

// Contract item 20a: the tier is set by code from the card's kind and trialNctId; the fake applies the same rule.
const TIER_OF_KIND = { trial: 'registry_record', paper: 'journal_paper', preprint: 'preprint', drug_label: 'drug_label',
  patent: 'patent', other: 'compound_record', web: 'web' } as const;
for (const source of SOURCES) {
  source.tier = source.card.kind === 'paper' && source.trialNctId ? 'trial_linked_paper' : TIER_OF_KIND[source.card.kind];
}

const url = (id: string) => SOURCES.find((s) => s.passages.some((p) => p.id === id))!.url;

export const REPORT_MARKDOWN = `## Summary

In one randomised trial of 1,200 adults, drug X lowered the rate of outcome Y at 12 months compared with placebo (8.1% vs 11.4%) [P1](${url('P1')}), [P2](${url('P2')}). The trial's registry entry gives the same primary outcome and time frame [P6](${url('P6')}).

## Safety

More patients stopped drug X because of adverse events (6.2% vs 3.8%) [P3](${url('P3')}).

## Uncertainty

A preprint with 36 months of follow-up found the difference had narrowed and was no longer significant; it has not been peer reviewed [P4](${url('P4')}), [P5](${url('P5')}). Older adults were under-represented [P11](${url('P11')}), and a trial in adults over 75 is still recruiting [P8](${url('P8')}). A dose-finding trial completed in April 2024 [P13](${url('P13')}).

| Source | Population | Outcome Y, drug X vs placebo |
|---|---|---|
| TRIAL-X [P6](${url('P6')}) | 1,200 adults | 8.1% vs 11.4% at 12 months [P1](${url('P1')}) |

## Sources

${SOURCES.filter((s) => s.id !== 'S8').map((s) => `${s.id}. [${s.title}](${s.url})${s.publicationDate ? `, ${s.publicationDate.slice(0, 4)}` : ''}`).join('\n\n')}
`;

export const REPORT: NonNullable<TaskView['report']> = {
  markdown: REPORT_MARKDOWN,
  citationCheck: { cited: 10, resolved: 10 },
  // Contract item 20b and c: what the system set out to find, and how recent the evidence is.
  namedStudies: [
    { name: 'TRIAL-X', origin: 'follow_up', namedIn: ['P2', 'P11'], status: 'found_cited', searchIds: ['search-2-01'], sourceIds: ['S3'] },
    { name: 'DOSE-X', origin: 'plan', namedIn: [], status: 'found_cited', searchIds: ['search-1-01'], sourceIds: ['S9'] },
    { name: 'LONG-X', origin: 'plan', title: 'Long-term outcomes of drug X in condition Z', namedIn: [], status: 'not_found', searchIds: ['search-1-04'], sourceIds: [] },
    { name: 'EXTEND-Z', origin: 'follow_up', namedIn: ['P4'], status: 'not_searched', reason: 'over_cap', searchIds: [], sourceIds: [] },
  ],
  asOf: {
    searchedAt: '2026-12-12T10:00:40Z', searches: 8, failedSearches: 0,
    datasets: ['valyu/valyu-clinical-trials', 'valyu/valyu-pubmed', 'valyu/valyu-biorxiv', 'valyu/valyu-patents', 'valyu/valyu-drug-labels'],
    newestEvidence: '2025-01-01',
  },
  numbersNotFound: [
    { sentence: 'More patients stopped drug X because of adverse events (6.2% vs 3.8%).', sentenceIndex: 2,
      number: '3.8%', passageIds: ['P3'] },
  ],
};
