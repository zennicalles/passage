import { z } from 'zod';
import { CompletedReason, FailedReason, SearchStatus, SourceFamily, Stage, StopReason, TaskStatus } from './lists.ts';
import { DateRange, TaskOptions } from './request.ts';
import { Source } from './source.ts';

const IsoTime = z.iso.datetime();
const Usd = z.number().nonnegative();

/** One Valyu search: the research trail the web app shows, live as each one finishes. */
export const SearchRecord = z.object({
  /** The step key: search-{round}-{index}, e.g. 'search-1-03'. */
  id: z.string().regex(/^search-[12]-\d{2}$/),
  /** 2 = following up a study the first round's sources named. */
  round: z.union([z.literal(1), z.literal(2)]),
  trigger: z.object({ name: z.string(), namedIn: z.array(z.string()) }).optional(),
  subQuestionId: z.string().optional(),
  query: z.string(),
  family: SourceFamily,
  includedSources: z.array(z.string()),
  dateRange: DateRange.optional(),
  status: SearchStatus,
  resultCount: z.number().int().nonnegative().optional(),
  costUsd: Usd.optional(),
  ms: z.number().int().nonnegative().optional(),
  /** Valyu's warnings as returned; the web app shows their text on failed and partial searches. */
  warnings: z.array(z.object({ type: z.string(), message: z.string() })).optional(),
  /** What went wrong, in words for the user. The internal cause stays in the ledger. */
  error: z.string().optional(),
});
export type SearchRecord = z.infer<typeof SearchRecord>;

export const PlanItem = z.object({ id: z.string(), question: z.string(), family: SourceFamily });
export type PlanItem = z.infer<typeof PlanItem>;

/**
 * Whether the question was read as clinical (today's sources: papers, trials, web) or not (preprints in place of
 * trials). by 'fallback': the classifier failed, refused or was not run (a task resumed from before it existed), so
 * the clinical path was taken.
 */
export const QuestionKind = z.object({ kind: z.enum(['clinical', 'non_clinical']), by: z.enum(['model', 'fallback']) });
export type QuestionKind = z.infer<typeof QuestionKind>;

export const Progress = z.object({
  stage: Stage,
  /** One plain line, e.g. "Searching clinical trials (3 of 6)". */
  message: z.string(),
  stepsDone: z.number().int().nonnegative(),
  /** Steps the task expects to run; present once the plan exists. */
  totalSteps: z.number().int().nonnegative().optional(),
  plan: z.array(PlanItem).optional(),
  searches: z.array(SearchRecord),
  /** Set once the question's kind is known, before the plan is used. */
  questionKind: QuestionKind.optional(),
});
export type Progress = z.infer<typeof Progress>;

/**
 * One line of what a task cost. kind says what was bought; detail says which (a Valyu dataset, a model id).
 * The lines add up to spentUsd + possiblyChargedUsd.
 */
export const CostLine = z.object({
  kind: z.enum(['valyu_results', 'model_input_tokens', 'model_output_tokens', 'model_thinking_tokens', 'compute_seconds', 'possibly_charged']),
  detail: z.string().optional(),
  units: z.number().nonnegative(),
  unitPriceUsd: Usd,
  usd: Usd,
  /** Compute is worker time × Cloud Run's published rate; possibly-charged calls are counted at their worst case. */
  estimated: z.literal(true).optional(),
});
export type CostLine = z.infer<typeof CostLine>;

export const Cost = z.object({
  /** Measured: Valyu's total_deduction_dollars plus model token usage times the price table. */
  spentUsd: Usd,
  /** Calls whose outcome is unknown (a timeout, or a crash after the call), counted at their worst case. */
  possiblyChargedUsd: Usd,
  /** Set aside for calls in flight right now. */
  reservedUsd: Usd,
  /** Set when a call cost more than it reserved: the total above the reservations. Already inside spentUsd. The task stopped optional spending at that point. */
  overChargeUsd: Usd.optional(),
  /** computeUsd is an estimate: worker seconds times Cloud Run's published per-second rate. */
  byKind: z.object({ valyuUsd: Usd, modelUsd: Usd, computeUsd: Usd }),
  /** Set once the task is final. */
  lines: z.array(CostLine).optional(),
});
export type Cost = z.infer<typeof Cost>;

export const Limits = z.object({
  capUsd: Usd,
  /** Paid calls. */
  maxSteps: z.number().int().positive(),
  /** Active worker time, added up across attempts. */
  maxRuntimeMs: z.number().int().positive(),
});
export type Limits = z.infer<typeof Limits>;

export const NumberNotFound = z.object({
  sentence: z.string(),
  sentenceIndex: z.number().int().nonnegative(),
  /** A number in the sentence that none of its cited passages contains. */
  number: z.string(),
  passageIds: z.array(z.string()),
  /**
   * The id, in the report's numbering ("P21"), of another passage of an already-cited source that holds the number
   * beside the same word or unit (a bare digit match sets nothing), so the page can link to it. Still a flag: code
   * never adds that passage to the sentence's citations.
   */
  foundIn: z.string().regex(/^P\d+$/, 'a passage id, e.g. P21').optional(),
  /** The trial name the flagged digit belongs to ("TRIUMPH-3"), when no cited passage, title or the question gives it. */
  name: z.string().optional(),
}).refine((n) => n.foundIn === undefined || n.name === undefined, { message: 'at most one of foundIn and name' });
export type NumberNotFound = z.infer<typeof NumberNotFound>;

const NctId = z.string().regex(/^NCT\d{8}$/);
/** YYYY, YYYY-MM or YYYY-MM-DD: a date only as precise as its source gave it. */
const PartialDate = z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, 'use YYYY, YYYY-MM or YYYY-MM-DD');

/** A study the system set out to find: named by the planner, or by the follow-up step from a passage. */
export const NamedStudy = z.object({
  name: z.string(),
  origin: z.enum(['plan', 'follow_up']),
  /** The expected paper title, when the planner gave one. */
  title: z.string().optional(),
  /** Passage ids that name it; empty for the planner's names. */
  namedIn: z.array(z.string()),
  status: z.enum(['not_searched', 'not_found', 'found_not_cited', 'found_cited']),
  searchIds: z.array(z.string()),
  sourceIds: z.array(z.string()),
  /**
   * Sources the study's own search returned whose title names it but which are not its own report: reviews,
   * commentary, secondary analyses. Set by code, absent when there are none. They do not change the status: a study
   * with related sources and no own report is not_found.
   */
  relatedSourceIds: z.array(z.string().regex(/^S\d+$/, 'a source id, e.g. S4')).min(1).max(10).optional(),
  /** Why code did not search it. */
  reason: z.enum(['already_held', 'over_cap', 'not_in_passage', 'duplicate', 'bad_name']).optional(),
}).refine((s) => !s.relatedSourceIds?.some((id) => s.sourceIds.includes(id)), { message: "a related source is not also the study's own source" });
export type NamedStudy = z.infer<typeof NamedStudy>;

/** What was searched and how recent the evidence is. The Markdown's as-of line is built from this. */
export const AsOf = z.object({
  searchedAt: IsoTime,
  searches: z.number().int().nonnegative(),
  failedSearches: z.number().int().nonnegative(),
  datasets: z.array(z.string()),
  /** Newest trusted publication date among the selected sources; never padded to a day. */
  newestEvidence: PartialDate.optional(),
  dateRange: DateRange.optional(),
});
export type AsOf = z.infer<typeof AsOf>;

/** A sentence naming a held trial that cites neither its registry record nor a source linked to it. A warning. */
export const TrialFlag = z.object({
  sentence: z.string(),
  sentenceIndex: z.number().int().nonnegative(),
  nctId: NctId,
  passageIds: z.array(z.string()),
});
export type TrialFlag = z.infer<typeof TrialFlag>;

export const Report = z.object({
  /** Each [P12] is a Markdown link to its source; a "## Sources" list ends the report. */
  markdown: z.string(),
  citationCheck: z.object({ cited: z.number().int().nonnegative(), resolved: z.number().int().nonnegative() }),
  /** Why a complete_partial report stopped early, in words for the user. */
  note: z.string().optional(),
  numbersNotFound: z.array(NumberNotFound),
  /**
   * Unset when the writer's normal path produced the report. effort_low: the first answer was cut off and the one
   * re-ask ran at effort low. first_answer: the re-ask was cut off or unusable, so the report is the first answer with
   * its faults dropped or flagged.
   */
  writerFallback: z.enum(['effort_low', 'first_answer']).optional(),
  namedStudies: z.array(NamedStudy).max(8).optional(),
  asOf: AsOf.optional(),
  trialFlags: z.array(TrialFlag).optional(),
});
export type Report = z.infer<typeof Report>;

export const TaskError = z.object({
  reason: FailedReason,
  /** For the user: what happened and what to try. */
  message: z.string(),
  /** True when submitting the same question again may work. */
  retryable: z.boolean(),
  step: z.string().optional(),
  provider: z.enum(['valyu', 'model']).optional(),
});
export type TaskError = z.infer<typeof TaskError>;

export const TaskSummary = z.object({
  id: z.string(),
  status: TaskStatus,
  question: z.string(),
  /** Set once the task is final. */
  outcome: StopReason.optional(),
  /** Set when the task ran a simulated failure; such tasks are left out of cost figures and evals. */
  simulated: z.literal(true).optional(),
  createdAt: IsoTime,
  startedAt: IsoTime.optional(),
  finishedAt: IsoTime.optional(),
  /** Goes up on every write; it is also the ETag. */
  version: z.number().int().nonnegative(),
  /** spentUsd + possiblyChargedUsd. */
  costUsd: Usd,
});
export type TaskSummary = z.infer<typeof TaskSummary>;

const TaskViewFields = TaskSummary.extend({
  options: TaskOptions,
  progress: Progress,
  cost: Cost,
  limits: Limits,
  report: Report.optional(),
  sources: z.array(Source).optional(),
  error: TaskError.optional(),
  /** How long the client should wait before polling again; 0 once the task is final. */
  pollAfterMs: z.number().int().nonnegative(),
});

/** GET /tasks/:task_id. The checks below keep status, outcome, report and error consistent. */
export const TaskView = TaskViewFields.superRefine((t, ctx) => {
  const problem = (message: string) => ctx.addIssue({ code: 'custom', message });
  const final = t.status === 'completed' || t.status === 'failed';
  if (final !== (t.outcome !== undefined)) problem('outcome is set exactly when the task is final');
  if (final && t.pollAfterMs !== 0) problem('a final task has pollAfterMs 0');
  if (!final && t.pollAfterMs === 0) problem('a task still running has pollAfterMs above 0');
  if (t.status === 'completed') {
    if (!CompletedReason.safeParse(t.outcome).success) problem('a completed task has outcome complete, complete_partial or no_evidence');
    if (!t.report || !t.sources) problem('a completed task has a report and sources');
    const held = new Set(t.sources?.map((s) => s.id));
    for (const study of t.report?.namedStudies ?? []) {
      if (study.relatedSourceIds?.some((id) => !held.has(id))) problem(`${study.name}: a related source is one of the report's sources`);
    }
  } else if (t.report || t.sources) {
    problem('only a completed task has a report and sources');
  }
  if (t.status === 'failed') {
    if (!t.error) problem('a failed task has an error');
    else if (t.error.reason !== t.outcome) problem('error.reason equals outcome');
  } else if (t.error) {
    problem('only a failed task has an error');
  }
});
export type TaskView = z.infer<typeof TaskView>;

export const CreateTaskResponse = z.object({ task: TaskSummary });
export type CreateTaskResponse = z.infer<typeof CreateTaskResponse>;

export const ListTasksResponse = z.object({ tasks: z.array(TaskSummary), nextCursor: z.string().optional() });
export type ListTasksResponse = z.infer<typeof ListTasksResponse>;

export const HealthResponse = z.object({ status: z.literal('ok'), version: z.string(), commit: z.string() });
export type HealthResponse = z.infer<typeof HealthResponse>;
