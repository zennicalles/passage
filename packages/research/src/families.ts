import type { DateRange, SourceFamily, ValyuSearchOptions } from '@research-service/shared';

/**
 * Search settings per source family, chosen on the research round's 88 saved searches:
 * - papers: PubMed with abstracts. includeAbstracts moved the NEJM SELECT paper from missing to first, same price.
 * - preprints: strict scope. Advisory scope returned nothing from one of three datasets; strict returned 2 from each.
 *   ChemRxiv is left out: $0.005 a result against $0.0003125, and off-centre for clinical questions.
 * - trials: 3 results at 12,000 characters. At 3,000 to 4,000, 24 of 31 trial records lost their interventions.
 * - web: journal biases. 4 of 5 results came from journals or PubMed with them, 1 of 5 without; web found the
 *   primary NEJM papers that the PubMed dataset did not return.
 * - patents, drug labels, compounds: searched only when the question asks for them (the planner decides).
 * maxPrice is left to the client (the dearest price for 1.5 times the results asked for). responseLength is always
 * set: unset, one trial came back at 284,764 characters.
 */
export const FAMILY_SEARCH: Readonly<Record<SourceFamily, ValyuSearchOptions>> = {
  papers: { includedSources: ['valyu/valyu-pubmed'], maxNumResults: 5, responseLength: 4000, includeAbstracts: true },
  preprints: {
    includedSources: ['valyu/valyu-arxiv', 'valyu/valyu-biorxiv', 'valyu/valyu-medrxiv'],
    scopePolicy: 'strict',
    maxNumResults: 6,
    responseLength: 4000,
  },
  trials: { includedSources: ['valyu/valyu-clinical-trials'], maxNumResults: 3, responseLength: 12000 },
  web: {
    searchType: 'web',
    maxNumResults: 5,
    responseLength: 4000,
    sourceBiases: JOURNAL_BIASES(),
  },
  patents: {
    includedSources: ['valyu/valyu-patents', 'valyu/valyu-patents-epo'],
    scopePolicy: 'strict',
    maxNumResults: 3,
    responseLength: 4000,
  },
  drug_labels: { includedSources: ['valyu/valyu-drug-labels'], maxNumResults: 2, responseLength: 4000 },
  compounds: {
    includedSources: ['valyu/valyu-chembl', 'valyu/valyu-pubchem'],
    scopePolicy: 'strict',
    maxNumResults: 2,
    responseLength: 4000,
  },
};

function JOURNAL_BIASES(): Record<string, number> {
  return { 'nejm.org': 5, 'thelancet.com': 5, 'jamanetwork.com': 5, 'pubmed.ncbi.nlm.nih.gov': 4, 'nature.com': 3 };
}

/** Families searched when the user picks none: the planner may add the others only when the question asks. */
export const DEFAULT_FAMILIES: readonly SourceFamily[] = ['papers', 'trials', 'web'];
/**
 * Families code forces for a question read as outside medicine: preprints in place of the trial registry.
 * `experiments/INDEX.md`, "the question read as clinical or not".
 */
export const NON_CLINICAL_FAMILIES: readonly SourceFamily[] = ['papers', 'preprints', 'web'];
/** The families code forces for a question of this kind. */
export function defaultFamilies(kind: QuestionKindName = 'clinical'): readonly SourceFamily[] {
  return kind === 'non_clinical' ? NON_CLINICAL_FAMILIES : DEFAULT_FAMILIES;
}
/** How the question was read: clinical (and every doubt or failure), or clearly outside medicine. */
export type QuestionKindName = 'clinical' | 'non_clinical';
/** The kind and how it was reached: the model's answer, or the clinical fallback (a failure, an odd answer, a resume). */
export interface QuestionKind {
  kind: QuestionKindName;
  by: 'model' | 'fallback';
}
/** Families the planner may route to only when the question names them (patents, labels, compounds). */
export const ON_REQUEST_FAMILIES: readonly SourceFamily[] = ['preprints', 'patents', 'drug_labels', 'compounds'];

/**
 * Follow-up round (follow the named study): a search by the study's name. The web route found every missing
 * landmark trial in testing (9 of 9 by hand-picked names, best case); the PubMed route found none of them.
 */
export const FOLLOW_UP_SEARCH: ValyuSearchOptions = {
  searchType: 'web',
  maxNumResults: 3,
  responseLength: 4000,
  sourceBiases: JOURNAL_BIASES(),
};

/** The options for one search: the family's settings plus the task's date range (every round uses it). */
export function searchOptions(base: ValyuSearchOptions, dateRange?: DateRange): ValyuSearchOptions {
  const o: ValyuSearchOptions = structuredClone(base);
  if (dateRange?.from) o.startDate = dateRange.from;
  if (dateRange?.to) o.endDate = dateRange.to;
  return o;
}
