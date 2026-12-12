// The model client in use: Claude Haiku 5.5 through Anthropic's API, with the official SDK. Same rule as the other
// clients: retry only what is free (429, 529, a refused connection) and hand anything that may have cost money to
// runStep as a ProviderFailure. The SDK's own retries are off and every attempt has its own timeout.
import Anthropic from '@anthropic-ai/sdk';
import { ProviderFailure, type CostLine, type ModelClient, type ModelRequest, type ModelResponse } from '@research-service/shared';
import { recordCostLines, recordReceipt } from './metering.ts';
import { realClock, type Clock } from './pacer.ts';
import type { ModelPrice } from './prices.ts';

export const ANTHROPIC_MODEL = 'claude-haiku-5-5';

/**
 * Claude Haiku 5.5, dollars per token, from platform.claude.com/docs/en/about-claude/pricing (read 12 Dec 2026):
 * "$0.10 / MTok" in and "$0.50 / MTok" out "for prompts up to 100,000 tokens", "$0.50 / MTok" and "$2.50 / MTok"
 * over; "a request whose prompt is over 100,000 tokens pays higher prices" on all of it. Thinking is billed as output
 * and `output_tokens` already includes it.
 */
export const HAIKU_PRICE_USD = {
  upTo100k: { inputPerToken: 0.1 / 1_000_000, outputPerToken: 0.5 / 1_000_000 } satisfies ModelPrice,
  over100k: { inputPerToken: 0.5 / 1_000_000, outputPerToken: 2.5 / 1_000_000 } satisfies ModelPrice,
  thresholdTokens: 100_000,
};

/**
 * Characters per input token we assume before sending, so that characters / this is an upper bound on tokens.
 * Measured on 12 Dec 2026 with Anthropic's free token-counting endpoint over saved Valyu responses (scripts/count-tokens.mjs):
 * 1.91 (ChEMBL/PubChem/web) to 2.98 (EPO patents), PubMed abstracts 2.49, trials 2.54, English prompts 2.74.
 * 1.8 sits below the lowest. The common rule of thumb of 3 characters a token would have under-reserved by up to a
 * third here.
 */
export const HAIKU_CHARS_PER_TOKEN = 1.8;

/** What the budget needs to know about a model before it may run: its prices and how to bound a prompt's tokens. */
export interface ModelPricing {
  price: { upTo100k: ModelPrice; over100k: ModelPrice; thresholdTokens: number };
  /** Characters per input token assumed before sending, at or below the lowest measured for this model. */
  charsPerToken: number;
}

/**
 * Every model the service may run, with its prices and token bound. A model id not here is refused at start-up
 * (modelPricing), because the cap rests on these numbers: another model's calls priced as Haiku's would be wrong.
 */
export const MODEL_PRICING: Readonly<Record<string, ModelPricing>> = {
  [ANTHROPIC_MODEL]: { price: HAIKU_PRICE_USD, charsPerToken: HAIKU_CHARS_PER_TOKEN },
};

/** The model's prices and token bound, or an error naming the model if it has none. */
export function modelPricing(model: string): ModelPricing {
  const pricing = Object.hasOwn(MODEL_PRICING, model) ? MODEL_PRICING[model] : undefined;
  if (!pricing) {
    throw new Error(`No prices or token bound for model "${model}": add it to MODEL_PRICING (packages/providers/src/anthropic-client.ts) before running it. Known: ${Object.keys(MODEL_PRICING).join(', ')}.`);
  }
  return pricing;
}

/**
 * Per attempt: 30 s for the prompt and thinking plus 10 ms per output token allowed, at least 60 s.
 * An 8,000-token plan gets 110 s; the 32,000-token writer 350 s.
 */
export function modelTimeoutMs(maxOutputTokens: number): number {
  return Math.max(60_000, 30_000 + maxOutputTokens * 10);
}

const priceFor = (pricing: ModelPricing, inputTokens: number) =>
  inputTokens > pricing.price.thresholdTokens ? pricing.price.over100k : pricing.price.upTo100k;

/** Tokens the API adds to every request (8 measured with the token counter), with room to spare. */
export const HAIKU_REQUEST_OVERHEAD_TOKENS = 50;
/**
 * Structured output adds a system prompt built from the schema: a real call with a 170-character schema and 144
 * characters of text used 270 input tokens (12 Dec 2026). Reserved as a fixed amount plus the schema's own size.
 */
export const HAIKU_SCHEMA_OVERHEAD_TOKENS = 300;

/** Input tokens a request can use at most: its text, the schema and the API's own additions. */
export function modelInputTokensBound(pricing: ModelPricing, request: ModelRequest): number {
  const schemaChars = request.responseSchema ? JSON.stringify(request.responseSchema).length : 0;
  const textTokens = Math.ceil((request.system.length + request.prompt.length + schemaChars) / pricing.charsPerToken);
  return textTokens + HAIKU_REQUEST_OVERHEAD_TOKENS + (request.responseSchema ? HAIKU_SCHEMA_OVERHEAD_TOKENS : 0);
}

/** The most one call can cost. Thinking counts toward max_tokens, so maxOutputTokens bounds it. */
export function modelWorstCaseUsd(pricing: ModelPricing, request: ModelRequest): number {
  const inputTokens = modelInputTokensBound(pricing, request);
  const price = priceFor(pricing, inputTokens);
  return inputTokens * price.inputPerToken + request.maxOutputTokens * price.outputPerToken;
}

/** The recorded cost. `outputTokens` is the visible answer and `thoughtsTokens` the thinking; both are billed as output. */
export function modelCostUsd(pricing: ModelPricing, usage: ModelResponse['usage']): number {
  const price = priceFor(pricing, usage.inputTokens);
  return usage.inputTokens * price.inputPerToken + (usage.outputTokens + usage.thoughtsTokens) * price.outputPerToken;
}

const HAIKU = MODEL_PRICING[ANTHROPIC_MODEL]!;
/** The same three, for Haiku 5.5 (the model in use). */
export const haikuInputTokensBound = (request: ModelRequest): number => modelInputTokensBound(HAIKU, request);
export const haikuWorstCaseUsd = (request: ModelRequest): number => modelWorstCaseUsd(HAIKU, request);
export const haikuCostUsd = (usage: ModelResponse['usage']): number => modelCostUsd(HAIKU, usage);

/** One call's cost as lines: input, visible output, thinking. They add up to modelCostUsd(pricing, usage). */
export function modelCostLines(pricing: ModelPricing, usage: ModelResponse['usage'], model: string): CostLine[] {
  const price = priceFor(pricing, usage.inputTokens);
  const line = (kind: CostLine['kind'], units: number, unitPriceUsd: number): CostLine => ({ kind, detail: model, units, unitPriceUsd, usd: units * unitPriceUsd });
  return [
    line('model_input_tokens', usage.inputTokens, price.inputPerToken),
    line('model_output_tokens', usage.outputTokens, price.outputPerToken),
    line('model_thinking_tokens', usage.thoughtsTokens, price.outputPerToken),
  ].filter((l) => l.units > 0);
}
export const haikuCostLines = (usage: ModelResponse['usage'], model: string): CostLine[] => modelCostLines(HAIKU, usage, model);

/**
 * What Anthropic's structured output refuses (free HTTP 400), found on real calls on 12 Dec 2026: an
 * object without `additionalProperties: false`, `maxItems`, and `minimum` on an integer. Checked before sending, and
 * by the scripted model, so a test finds a bad schema before a real call does. Returns the problems, with paths.
 */
export function anthropicSchemaProblems(schema: unknown, path = '$'): string[] {
  if (Array.isArray(schema)) return schema.flatMap((s, i) => anthropicSchemaProblems(s, `${path}[${i}]`));
  if (!schema || typeof schema !== 'object') return [];
  const s = schema as Record<string, unknown>;
  const problems: string[] = [];
  if (s.type === 'object' && s.additionalProperties !== false) problems.push(`${path}: an object needs additionalProperties: false`);
  if ('maxItems' in s) problems.push(`${path}: maxItems is not supported`);
  if (s.type === 'integer' && 'minimum' in s) problems.push(`${path}: minimum on an integer is not supported`);
  for (const [key, value] of Object.entries(s)) {
    if (key === 'properties' && value && typeof value === 'object') {
      for (const [name, sub] of Object.entries(value)) problems.push(...anthropicSchemaProblems(sub, `${path}.properties.${name}`));
    } else if (value && typeof value === 'object') {
      problems.push(...anthropicSchemaProblems(value, `${path}.${key}`));
    }
  }
  return problems;
}

/** Throws the failure Anthropic would answer with, without the call. */
export function assertAnthropicSchema(schema: Record<string, unknown> | undefined): void {
  if (!schema) return;
  const problems = anthropicSchemaProblems(schema);
  if (problems.length > 0) throw new ProviderFailure('model', 'rejected', false, 0, 400, `schema_unsupported: ${problems.join('; ')}`);
}

export interface AnthropicClientConfig {
  apiKey: string;
  model?: string;
  baseURL?: string;
  clock?: Clock;
  timeoutMsFor?: (maxOutputTokens: number) => number;
}

const MAX_FREE_ATTEMPTS = 3;
const FREE_RETRY_WAIT_MS = [5_000, 10_000];

/** The system error code under an SDK error (ECONNRESET, UND_ERR_SOCKET...), so a network failure says what happened. */
function systemCode(error: unknown): string | undefined {
  let e: unknown = error;
  let found: string | undefined;
  for (let depth = 0; depth < 5 && e && typeof e === 'object'; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]+$/.test(code)) found = code;
    e = (e as { cause?: unknown }).cause;
  }
  return found;
}

function connectionRefused(error: unknown): boolean {
  let e: unknown = error;
  for (let depth = 0; depth < 5 && e && typeof e === 'object'; depth++) {
    if ((e as { code?: unknown }).code === 'ECONNREFUSED') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/** Sorts an SDK error. `free` errors cost nothing and are retried here; the rest go to runStep. Exported for tests. */
export function classifyAnthropicError(error: unknown): { free: boolean; waitMs?: number; failure: ProviderFailure } {
  const fail = (kind: ProviderFailure['kind'], possiblyCharged: boolean, status?: number, code?: string) => new ProviderFailure('model', kind, possiblyCharged, 1, status, code);
  if (error instanceof Anthropic.APIConnectionTimeoutError) return { free: false, failure: fail('timeout', true) };
  if (error instanceof Anthropic.APIConnectionError) {
    const code = systemCode(error);
    return connectionRefused(error) ? { free: true, waitMs: 1_000, failure: fail('network', false, undefined, code) } : { free: false, failure: fail('network', true, undefined, code) };
  }
  if (error instanceof Anthropic.APIError && typeof error.status === 'number') {
    const s = error.status;
    if (s === 429) {
      // A spend-cap 429 has no retry-after and keeps failing; it is still free, and gives up after three tries.
      const retryAfter = Number(error.headers?.get('retry-after'));
      return { free: true, ...(retryAfter > 0 ? { waitMs: Math.min(retryAfter * 1000, 30_000) } : {}), failure: fail('rate_limited', false, s) };
    }
    if (s === 529) return { free: true, failure: fail('server', false, s) };
    if (s === 402) return { free: false, failure: fail('out_of_credit', false, s) };
    if (s === 408 || s === 504) return { free: false, failure: fail('timeout', true, s) };
    if (s >= 500) return { free: false, failure: fail('server', true, s) };
    return { free: false, failure: fail('rejected', false, s) };
  }
  // Not an SDK error: name it, so a failure of our own code is not read as a network fault.
  return { free: false, failure: fail('network', true, undefined, systemCode(error) ?? (error instanceof Error ? error.name : typeof error)) };
}

/** minimal turns thinking off; the others set the effort. Unset leaves the model's default (adaptive, medium). */
function thinkingParams(level: ModelRequest['thinkingLevel']) {
  if (!level) return {};
  if (level === 'minimal') return { thinking: { type: 'disabled' as const }, effort: 'low' as const };
  return { effort: level };
}

export function createAnthropicClient(config: AnthropicClientConfig): ModelClient {
  const model = config.model ?? ANTHROPIC_MODEL;
  const pricing = modelPricing(model);
  const clock = config.clock ?? realClock;
  const timeoutMsFor = config.timeoutMsFor ?? modelTimeoutMs;
  const client = new Anthropic({ apiKey: config.apiKey, maxRetries: 0, ...(config.baseURL ? { baseURL: config.baseURL } : {}) });

  return {
    worstCaseUsd: (request) => modelWorstCaseUsd(pricing, request),
    costLines: (usage, detail) => modelCostLines(pricing, usage, detail),

    async generate(request, signal) {
      assertAnthropicSchema(request.responseSchema);
      const { thinking, effort } = thinkingParams(request.thinkingLevel);
      for (let attempt = 1; ; attempt++) {
        signal.throwIfAborted();
        const started = clock.now();
        let message: Anthropic.Message;
        try {
          // temperature is not sent: this model rejects non-default sampling settings.
          message = await client.messages.create(
            {
              model,
              max_tokens: request.maxOutputTokens,
              system: request.system,
              messages: [{ role: 'user', content: request.prompt }],
              ...(thinking ? { thinking } : {}),
              ...(effort || request.responseSchema
                ? {
                    output_config: {
                      ...(effort ? { effort } : {}),
                      ...(request.responseSchema ? { format: { type: 'json_schema' as const, schema: request.responseSchema } } : {}),
                    },
                  }
                : {}),
            },
            { signal, timeout: timeoutMsFor(request.maxOutputTokens) },
          );
        } catch (error) {
          if (signal.aborted) throw signal.reason;
          const { free, waitMs, failure } = classifyAnthropicError(error);
          if (free && attempt < MAX_FREE_ATTEMPTS) {
            await clock.sleep(waitMs ?? FREE_RETRY_WAIT_MS[attempt - 1]!, signal);
            continue;
          }
          // A call that may have been charged is traced by Anthropic's request id, if the response got that far.
          const requestId = error instanceof Anthropic.APIError ? error.requestID : undefined;
          recordReceipt({ provider: 'anthropic', ...(requestId ? { requestId } : {}), ms: clock.now() - started, attempts: attempt, outcome: 'failed' });
          throw new ProviderFailure('model', failure.kind, failure.possiblyCharged, attempt, failure.httpStatus, failure.code);
        }

        const u = message.usage;
        const thoughtsTokens = u.output_tokens_details?.thinking_tokens ?? 0;
        const usage = {
          inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
          outputTokens: Math.max(0, u.output_tokens - thoughtsTokens),
          thoughtsTokens,
        };
        const costUsd = modelCostUsd(pricing, usage);
        recordCostLines(modelCostLines(pricing, usage, message.model));
        const outcome = message.stop_reason === 'refusal' ? 'refused' : message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded' ? 'truncated' : 'ok';
        const requestId = (message as { _request_id?: string | null })._request_id;
        recordReceipt({ provider: 'anthropic', id: message.id, ...(requestId ? { requestId } : {}), costUsd, ms: clock.now() - started, attempts: attempt, outcome });

        // The stop reason comes before the content: a cut-off or refused answer is a failure that was still billed.
        if (message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded') {
          throw new ProviderFailure('model', 'truncated', false, attempt, 200, message.stop_reason, costUsd);
        }
        if (message.stop_reason === 'refusal') {
          throw new ProviderFailure('model', 'refused', false, attempt, 200, 'refusal', costUsd);
        }
        const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
        return { text, usage, modelVersion: message.model, costUsd, ms: clock.now() - started, attempts: attempt };
      }
    },
  };
}
