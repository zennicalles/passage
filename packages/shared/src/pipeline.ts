// How the research pipeline (packages/research) runs inside the worker (apps/api).
// runStep (packages/providers) owns saving, retrying, timing and paying for each step; the pipeline owns what the
// steps do.
import type { FailedReason, Stage } from './lists.ts';
import type { ModelClient, ValyuClient } from './providers.ts';
import type { TaskOptions } from './request.ts';
import type { Source } from './source.ts';
import type { PlanItem, QuestionKind, Report, SearchRecord } from './task.ts';
import type { z } from 'zod';

export interface StepSpec<T> {
  /**
   * The step's logical position, `{stage}-{round}-{index}`: 'plan-1-00', 'search-1-03', 'select-1-00',
   * 'gap-1-00', 'write-1-00', 'check-1-00'. Never built from text a model wrote: a replay must find the same key.
   */
  key: string;
  /** Code steps cost nothing but are still saved, so a replay reuses their output (select's numbering, for one). */
  kind: 'valyu' | 'model' | 'code';
  /** The most one attempt can cost (the client's worstCaseUsd); 0 for code. */
  worstCaseUsd: number;
  /** Optional steps (more searches, the follow-up round) are skipped once 80% of the cap is used. */
  optional?: boolean;
  /** The writer's money is set aside when the task starts; its steps draw on that, not on what research left. */
  fromWriterReserve?: boolean;
  /**
   * false: a paid step that does not count toward the task's paid-call limit (maxSteps). Its money still reserves
   * and counts against the cap like any other. For the question-kind call, so the clinical path's calls are unchanged.
   */
  countsTowardStepLimit?: false;
  /** Does the work. The value must survive JSON (it is saved and replayed). Return what the attempt really cost. */
  run(signal: AbortSignal): Promise<{ value: T; costUsd: number }>;
}

/**
 * Why a step was not run. cap: its worst case did not fit what is left of the cap. wrap_up: it was optional
 * and the task is past 80% of the cap. step_limit: the task has used its paid calls (the writer's are kept back).
 */
export type SkipReason = 'cap' | 'wrap_up' | 'step_limit';

export type StepOutcome<T> =
  | { status: 'done'; value: T; replayed: boolean }
  | { status: 'skipped'; reason: SkipReason };

/**
 * Runs one step at most once per task. A step already done is replayed from the ledger. A paid step reserves
 * its worst case first, and after a ProviderFailure that may have cost money (timeout, 5xx, lost connection)
 * counts that attempt as possibly charged and tries again under a fresh reservation, up to 2 more times, while
 * the budget allows. A failure that is not retried is saved and rethrown, so a replay rethrows it too.
 */
export type RunStep = <T>(spec: StepSpec<T>) => Promise<StepOutcome<T>>;

/** What the web app sees while the task runs. Each call is saved at once. */
export interface ProgressSink {
  stage(stage: Stage, message: string): Promise<void>;
  plan(items: z.infer<typeof PlanItem>[]): Promise<void>;
  /** Adds the record, or replaces the one with the same id. */
  search(record: SearchRecord): Promise<void>;
  /** How many steps the task now expects to run (set once the plan exists, raised if a follow-up round is added). */
  totalSteps?(total: number): Promise<void>;
  /** The question's kind, once known (before the plan is used, so an early failure still shows it). */
  questionKind?(kind: QuestionKind): Promise<void>;
}

/** A step's record in the task's ledger: absent if it never began. */
export type StepState = 'done' | 'pending' | 'failed';

export interface PipelineContext {
  taskId: string;
  question: string;
  options: TaskOptions;
  runStep: RunStep;
  /**
   * Reads a step's record without running it, so the pipeline can tell a fresh task from a resumed one. The worker
   * always sets it. Absent only where every task starts on an empty ledger (in-process runs), so absent = undefined.
   */
  stepState?(key: string): Promise<StepState | undefined>;
  valyu: ValyuClient;
  model: ModelClient;
  progress: ProgressSink;
  /** True once spent + possibly charged reaches 80% of the cap: write with what you have. */
  wrapUpReached(): boolean;
  /** The follow-up round's switch for the evals' three arms. Set by env or in process only, never by the public API. */
  followUpArm: 'off' | 'control' | 'on';
  /** Aborts on the runtime cap, a lost lease or shutdown. Pass it on; the worker records why. */
  signal: AbortSignal;
}

/** The writer's output before rendering. Kept in result/final for the evals; not on the public API. */
export interface WrittenSentence {
  text: string;
  passageIds: string[];
  section: number;
  paragraph: number;
}

export interface PipelineResult {
  outcome: 'complete' | 'complete_partial' | 'no_evidence';
  /** The rendered report: links, Sources list, checks. `note` is set on complete_partial. */
  report: Report;
  sources: Source[];
  sentences: WrittenSentence[];
  headings: string[];
}

/** Thrown by the pipeline to end the task as failed with a reason of its own (no_sources, invalid_output, step_limit). */
export class PipelineStop extends Error {
  override readonly name = 'PipelineStop';
  readonly reason: FailedReason;
  readonly step: string | undefined;
  /** One sentence for the user, written by code, added after the reason's fixed message ("3 of 9 searches failed."). */
  readonly detail: string | undefined;

  constructor(reason: FailedReason, step?: string, detail?: string) {
    super(`pipeline stopped: ${reason}${step ? ` at ${step}` : ''}`);
    this.reason = reason;
    this.step = step;
    this.detail = detail;
  }
}

/** The sizes the worker needs before the task starts, to set aside the planner's and the writer's money. */
export interface PipelineLimits {
  plannerMaxOutputTokens: number;
  plannerMaxInputChars: number;
  writerMaxOutputTokens: number;
  writerMaxInputChars: number;
}

export type RunPipeline = (ctx: PipelineContext) => Promise<PipelineResult>;
