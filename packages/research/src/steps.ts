// Step helpers the research and writing halves both use.
import { PipelineStop, type ModelClient, type ModelRequest, type ModelResponse, type PipelineContext, type PipelineLimits, type SkipReason, type Source, type StepOutcome } from '@research-service/shared';

// Output limits include thinking: on Claude Haiku 5.5 thinking counts inside max_tokens, and a call that hits the
// limit is billed and returns no answer (a real call used 421 thinking tokens on a small summary at effort low).
// Worst cases at Haiku's price: planner and follow-up check about $0.004 each, writer about $0.021. The writer's
// limit is 32,000 because its thinking at default effort ran to about 20,000 tokens (`experiments/writer/INDEX.md`,
// "The new shape, reporting only").
export const PIPELINE_LIMITS: PipelineLimits = {
  plannerMaxOutputTokens: 8_000,
  plannerMaxInputChars: 12_000,
  writerMaxOutputTokens: 32_000,
  writerMaxInputChars: 90_000,
};
export const key = (stage: string, round: number, index: number) => `${stage}-${round}-${String(index).padStart(2, '0')}`;

/** A step skipped for the cap or the step limit, with no way to go on, ends the task with that reason. */
export function stopFor(reason: SkipReason, step: string): PipelineStop {
  return new PipelineStop(reason === 'step_limit' ? 'step_limit' : 'budget_exceeded', step);
}

export async function must<T>(p: Promise<StepOutcome<T>>, step: string): Promise<T> {
  const o = await p;
  if (o.status !== 'done') throw stopFor(o.reason, step);
  return o.value;
}

export async function generate(ctx: PipelineContext, request: ModelRequest, signal: AbortSignal, model: ModelClient = ctx.model) {
  const r: ModelResponse = await model.generate(request, signal);
  return { value: r, costUsd: r.costUsd };
}

/** Model JSON, tolerating a ```json fence. Undefined when it does not parse. */
export function parseJson(text: string): unknown {
  const body = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** Passages in the order to keep them when input must be cut: every source's first passage, then every second, ... */
export function byPriority(sources: Source[]) {
  return sources
    .flatMap((s, si) => s.passages.map((p) => ({ ...p, si })))
    .sort((a, b) => a.order - b.order || a.si - b.si);
}

