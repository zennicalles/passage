import type { Clock } from '@research-service/providers';
import { createInMemoryRunStep, type MemoryLedger } from '@research-service/providers/testing';
import type { ModelClient, PipelineContext, Stage, TaskOptions, ValyuClient } from '@research-service/shared';
import { PROMPT_HASHES } from './prompts.ts';
import { research, runPipeline, type PipelineArms, type ResearchOptions, type RetrievalOutput } from './pipeline.ts';
import { loopResearch, runnerResearch, type ConverseClient, type Harness } from './harness.ts';

// The agent-loop arms, for evaluation runs: they import only this entry.
export { LOOP_PROMPT_HASH, createConverseClient, type ConverseClient, type Harness } from './harness.ts';

export interface RetrievalConfig {
  arm: PipelineContext['followUpArm'];
  valyu: ValyuClient;
  /** The planner and the gap check call it; runPipelineInMemory also writes with it. */
  model: ModelClient;
  /** Default 0.40, the task cap. */
  capUsd?: number;
  /** The writer's money, set aside at start (only runPipelineInMemory writes). */
  writerReserveUsd?: number;
  maxSteps?: number;
  signal?: AbortSignal;
  /** Retry waits use it; tests pass one that does not wait. */
  clock?: Clock;
  /**
   * Replay another run's round 1 (plan, searches, select) from its ledger, so the "on" arm follows up on exactly
   * what the "off" arm found. Replayed steps cost nothing here.
   */
  replayRound1From?: MemoryLedger;
  /** Replay every finished step of another run (a loop arm's turns and searches), for tests and re-scoring. */
  replayAllFrom?: MemoryLedger;
  /** Receives progress.totalSteps (tests). */
  onTotalSteps?: (total: number) => void;
  /** Experiment arms inside the fixed pipeline: who picks the families, and named-study search. */
  research?: ResearchOptions;
  /** Who decides the searches. Default 'fixed', the product. The loop arms need `converse`. */
  harness?: Harness;
  converse?: ConverseClient;
  /** The model that writes, in place of `model`. */
  writer?: ModelClient;
}

/** The gathering step of the chosen harness. */
function retrieveFor(config: RetrievalConfig): (ctx: PipelineContext) => Promise<RetrievalOutput> {
  const harness = config.harness ?? 'fixed';
  if (harness === 'fixed') return (ctx) => research(ctx, config.research ?? {});
  const converse = config.converse;
  if (!converse) throw new Error(`The ${harness} arm needs a converse client.`);
  return harness === 'loop-runner' ? (ctx) => runnerResearch(ctx, converse) : (ctx) => loopResearch(ctx, harness, converse);
}

function armsFor(config: RetrievalConfig): PipelineArms {
  return { retrieve: retrieveFor(config), ...(config.writer ? { writer: config.writer } : {}) };
}

export interface RetrievalRun extends RetrievalOutput {
  arm: RetrievalConfig['arm'];
  harness: Harness;
  promptHashes: typeof PROMPT_HASHES;
  /** Every step as the ledger holds it: request costs, values, failures. */
  ledger: MemoryLedger;
  costUsd: { valyu: number; model: number };
  stages: { stage: Stage; message: string }[];
}

const ROUND1_STEP = /^(plan-1|search-1|select-1)-\d{2}$/;

function context(question: string, options: TaskOptions, config: RetrievalConfig, taskId: string) {
  const signal = config.signal ?? new AbortController().signal;
  const { runStep, ledger, wrapUpReached, stepState } = createInMemoryRunStep({
    capUsd: config.capUsd ?? 0.4,
    writerReserveUsd: config.writerReserveUsd ?? 0,
    ...(config.maxSteps ? { maxSteps: config.maxSteps } : {}),
    ...(config.clock ? { clock: config.clock } : {}),
    signal,
  });
  if (config.replayRound1From) {
    for (const [key, step] of config.replayRound1From.steps) {
      if (ROUND1_STEP.test(key) && step.status === 'done') ledger.steps.set(key, structuredClone(step));
    }
  }
  if (config.replayAllFrom) {
    for (const [key, step] of config.replayAllFrom.steps) if (step.status === 'done') ledger.steps.set(key, structuredClone(step));
  }
  const stages: RetrievalRun['stages'] = [];
  const ctx: PipelineContext = {
    taskId,
    question,
    options,
    runStep,
    stepState,
    valyu: config.valyu,
    model: config.model,
    progress: {
      stage: async (stage, message) => void stages.push({ stage, message }),
      plan: async () => {},
      search: async () => {},
      totalSteps: async (total) => config.onTotalSteps?.(total),
    },
    wrapUpReached,
    followUpArm: config.arm,
    signal,
  };
  return { ctx, ledger, stages };
}

/**
 * Retrieval alone, for the evals: plan, round 1, select and the follow-up round under the chosen arm, with the
 * same step, budget and retry rules as the worker but an in-memory ledger.
 */
export async function runRetrieval(question: string, options: TaskOptions, config: RetrievalConfig): Promise<RetrievalRun> {
  const { ctx, ledger, stages } = context(question, options, config, 'eval-retrieval');
  const out = await retrieveFor(config)(ctx);
  return {
    ...out,
    arm: config.arm,
    harness: config.harness ?? 'fixed',
    promptHashes: PROMPT_HASHES,
    ledger,
    costUsd: { valyu: ledger.costByKind.valyuUsd, model: ledger.costByKind.modelUsd },
    stages,
  };
}

/** The whole pipeline in memory (evals/ end-to-end runs and this package's tests). */
export async function runPipelineInMemory(question: string, options: TaskOptions, config: RetrievalConfig) {
  const { ctx, ledger, stages } = context(question, options, config, 'eval-pipeline');
  // The loop arms' record (turns, searches, why it stopped) is kept, so full runs can save it too.
  let loop: RetrievalOutput['loop'];
  const retrieve = retrieveFor(config);
  const keepLoop = async (c: PipelineContext) => {
    const out = await retrieve(c);
    loop = out.loop;
    return out;
  };
  const result = await runPipeline(ctx, { ...armsFor(config), retrieve: keepLoop });
  return { result, loop, ledger, stages, costUsd: { valyu: ledger.costByKind.valyuUsd, model: ledger.costByKind.modelUsd } };
}
