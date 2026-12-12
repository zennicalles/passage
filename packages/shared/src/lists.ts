import { z } from 'zod';

export const TaskStatus = z.enum(['queued', 'running', 'completed', 'failed']);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const Stage = z.enum(['queued', 'planning', 'searching', 'selecting', 'writing', 'checking', 'done']);
export type Stage = z.infer<typeof Stage>;

/**
 * Why a task ended. The first three end `completed`; every other one ends `failed`. `no_evidence`: every search ran
 * and nothing found names the question's subject, a result in its own right, not a failure. `no_sources` is no longer
 * produced; it is kept so tasks stored before `no_evidence` existed still read.
 */
export const StopReason = z.enum([
  'complete',
  'complete_partial',
  'no_evidence',
  'no_sources',
  'provider_error',
  'provider_rejected',
  'out_of_credit',
  'budget_exceeded',
  'step_limit',
  'timeout',
  'invalid_output',
  'internal',
  'model_refused',
]);
export type StopReason = z.infer<typeof StopReason>;

export const CompletedReason = StopReason.extract(['complete', 'complete_partial', 'no_evidence']);
export type CompletedReason = z.infer<typeof CompletedReason>;
export const FailedReason = StopReason.exclude(['complete', 'complete_partial', 'no_evidence']);
export type FailedReason = z.infer<typeof FailedReason>;

/** The failures a caller may ask the server to simulate (only when the server allows it). */
/**
 * Failures a caller can ask for, honoured only when the server allows it, all with no paid call except
 * worker_crash. `provider_error` and `timeout` end the task failed with that reason. `no_sources` (name kept for
 * compatibility) shows the "Nothing found" result instead: completed, outcome no_evidence. `worker_crash` hard-kills the worker process mid-task on its first
 * attempt, after one paid step is saved and while the next is in flight; the task should then finish on a retry.
 */
export const SimulatedFailure = z.enum(['provider_error', 'timeout', 'no_sources', 'worker_crash']);
export type SimulatedFailure = z.infer<typeof SimulatedFailure>;

/**
 * failed: success:false, our timeout, or 0 results with warning source_unavailable.
 * partial: results plus source_unavailable. empty: 0 results and no such warning.
 * skipped_budget: not run because its reservation did not fit.
 */
export const SearchStatus = z.enum(['pending', 'done', 'partial', 'empty', 'failed', 'skipped_budget']);
export type SearchStatus = z.infer<typeof SearchStatus>;

export const SourceFamily = z.enum(['papers', 'preprints', 'trials', 'web', 'patents', 'drug_labels', 'compounds']);
export type SourceFamily = z.infer<typeof SourceFamily>;

/**
 * What kind of evidence a source is, set by code from its card and trialNctId. Nothing finer is claimed: code cannot
 * tell a peer-reviewed paper from a letter, and a paper linked to a trial is not always the trial's own paper.
 */
export const SourceTier = z.enum(['registry_record', 'trial_linked_paper', 'journal_paper', 'preprint', 'drug_label', 'patent', 'compound_record', 'web']);
export type SourceTier = z.infer<typeof SourceTier>;

export const CardKind = z.enum(['paper', 'preprint', 'trial', 'patent', 'drug_label', 'web', 'other']);
export type CardKind = z.infer<typeof CardKind>;

/** Every Valyu dataset we search, with its family. A result from any other source is dropped in select. */
export const FAMILY_BY_DATASET: Readonly<Record<string, SourceFamily>> = {
  'valyu/valyu-pubmed': 'papers',
  'valyu/valyu-arxiv': 'preprints',
  'valyu/valyu-biorxiv': 'preprints',
  'valyu/valyu-medrxiv': 'preprints',
  'valyu/valyu-chemrxiv': 'preprints',
  'valyu/valyu-clinical-trials': 'trials',
  web: 'web',
  'valyu/valyu-patents': 'patents',
  'valyu/valyu-patents-epo': 'patents',
  'valyu/valyu-drug-labels': 'drug_labels',
  'valyu/valyu-chembl': 'compounds',
  'valyu/valyu-pubchem': 'compounds',
};

export const CARD_KIND_BY_FAMILY: Readonly<Record<SourceFamily, CardKind>> = {
  papers: 'paper',
  preprints: 'preprint',
  trials: 'trial',
  web: 'web',
  patents: 'patent',
  drug_labels: 'drug_label',
  compounds: 'other',
};

/**
 * When one study comes back from several datasets, the record from the family listed first supplies the
 * source's identity and card (a web copy of a paper has no DOI field and can carry a wrong date).
 */
export const FAMILY_RANK: readonly SourceFamily[] = [
  'trials',
  'papers',
  'preprints',
  'patents',
  'drug_labels',
  'compounds',
  'web',
];
