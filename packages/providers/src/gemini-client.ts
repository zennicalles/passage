// The one place that calls the model: Gemini on Vertex AI through @google/genai 3.9.0, authenticated by the
// worker's service account (no key to store). Same rule as the Valyu client: retry only what is free (429), and
// hand anything that may have cost money to runStep as a ProviderFailure.
import { ApiError, GoogleGenAI, ThinkingLevel, type GoogleGenAIOptions } from '@google/genai';
import { ProviderFailure, type CostLine, type ModelClient, type ModelRequest, type ModelResponse } from '@research-service/shared';
import { realClock, type Clock } from './pacer.ts';
import { CHARS_PER_TOKEN_ESTIMATE, MODEL_PRICE_USD, modelPriceAt } from './prices.ts';

export interface GeminiClientConfig {
  model: string;
  /** Production: { vertexai: true, project, location: 'global' }. Tests: { apiKey, httpOptions: { baseUrl } }. */
  sdk: GoogleGenAIOptions;
  clock?: Clock;
  /** Tests shorten it; production uses modelTimeoutMs. */
  timeoutMsFor?: (maxOutputTokens: number) => number;
}

const MAX_FREE_ATTEMPTS = 3;
const RATE_LIMIT_WAITS_MS = [5_000, 10_000];

/**
 * Per attempt: 30 s for the prompt and thinking plus 10 ms per output token allowed, at least 60 s.
 * An 8,000-token report gets 110 s.
 */
export function modelTimeoutMs(maxOutputTokens: number): number {
  return Math.max(60_000, 30_000 + maxOutputTokens * 10);
}

/**
 * The most one call can cost. AN ESTIMATE, NOT YET CHECKED against a real call: it is a true worst case only if
 * (a) Gemini counts thinking tokens inside maxOutputTokens, and (b) input tokens never exceed characters / 3.
 * Check both against usageMetadata on the first real calls; a fix belongs here, not in the callers.
 */
export function modelWorstCaseUsd(request: ModelRequest): number {
  const inputTokens = Math.ceil((request.system.length + request.prompt.length) / CHARS_PER_TOKEN_ESTIMATE);
  return inputTokens * MODEL_PRICE_USD.inputPerToken + request.maxOutputTokens * MODEL_PRICE_USD.outputPerToken;
}

/** The recorded cost: tokens used, at the price charged on the day of the call. Thinking is billed as output. */
export function modelCostUsd(usage: ModelResponse['usage'], atMs: number): number {
  const price = modelPriceAt(atMs);
  return usage.inputTokens * price.inputPerToken + (usage.outputTokens + usage.thoughtsTokens) * price.outputPerToken;
}

export function geminiCostLines(usage: ModelResponse['usage'], model: string, atMs = Date.now()): CostLine[] {
  const price = modelPriceAt(atMs);
  return [
    { kind: 'model_input_tokens' as const, detail: model, units: usage.inputTokens, unitPriceUsd: price.inputPerToken, usd: usage.inputTokens * price.inputPerToken },
    { kind: 'model_output_tokens' as const, detail: model, units: usage.outputTokens, unitPriceUsd: price.outputPerToken, usd: usage.outputTokens * price.outputPerToken },
    { kind: 'model_thinking_tokens' as const, detail: model, units: usage.thoughtsTokens, unitPriceUsd: price.outputPerToken, usd: usage.thoughtsTokens * price.outputPerToken },
  ].filter((l) => l.units > 0);
}

const THINKING_LEVELS = { minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH } as const;

function causeCode(error: unknown): string | undefined {
  let e: unknown = error;
  for (let depth = 0; depth < 4 && e && typeof e === 'object'; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Sorts an error from the SDK. Exported for its unit test. */
export function classifyModelError(error: unknown, timedOut: boolean): { free: boolean; failure: ProviderFailure } {
  const fail = (kind: ProviderFailure['kind'], possiblyCharged: boolean, status?: number) => new ProviderFailure('model', kind, possiblyCharged, 1, status);
  if (timedOut) return { free: false, failure: fail('timeout', true) };
  if (error instanceof ApiError) {
    const s = error.status;
    if (s === 429) return { free: true, failure: fail('rate_limited', false, s) };
    if (s === 408 || s === 504) return { free: false, failure: fail('timeout', true, s) };
    if (s >= 500) return { free: false, failure: fail('server', true, s) };
    return { free: false, failure: fail('rejected', false, s) };
  }
  if (causeCode(error) === 'ECONNREFUSED') return { free: true, failure: fail('network', false) };
  return { free: false, failure: fail('network', true) };
}

export function createGeminiClient(config: GeminiClientConfig): ModelClient {
  const ai = new GoogleGenAI(config.sdk);
  const clock = config.clock ?? realClock;
  const timeoutMsFor = config.timeoutMsFor ?? modelTimeoutMs;

  return {
    worstCaseUsd: modelWorstCaseUsd,
    costLines: (usage, model) => geminiCostLines(usage, model),

    async generate(request, signal) {
      for (let attempt = 1; ; attempt++) {
        signal.throwIfAborted();
        const timeout = AbortSignal.timeout(timeoutMsFor(request.maxOutputTokens));
        const started = clock.now();
        try {
          const response = await ai.models.generateContent({
            model: config.model,
            contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
            config: {
              systemInstruction: request.system,
              maxOutputTokens: request.maxOutputTokens,
              ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
              ...(request.thinkingLevel ? { thinkingConfig: { thinkingLevel: THINKING_LEVELS[request.thinkingLevel] } } : {}),
              ...(request.responseSchema ? { responseMimeType: 'application/json', responseJsonSchema: request.responseSchema } : {}),
              // On by default in this SDK: it would quietly make further paid calls to finish a cut-off answer.
              automaticContinuation: false,
              abortSignal: AbortSignal.any([signal, timeout]),
            },
          });
          const meta = response.usageMetadata;
          const usage = {
            inputTokens: meta?.promptTokenCount ?? 0,
            outputTokens: meta?.candidatesTokenCount ?? 0,
            thoughtsTokens: meta?.thoughtsTokenCount ?? 0,
          };
          return {
            text: response.text ?? '',
            usage,
            modelVersion: response.modelVersion ?? config.model,
            costUsd: modelCostUsd(usage, started),
            ms: clock.now() - started,
            attempts: attempt,
          };
        } catch (error) {
          if (signal.aborted) throw signal.reason;
          const { free, failure } = classifyModelError(error, timeout.aborted);
          if (free && attempt < MAX_FREE_ATTEMPTS) {
            await clock.sleep(RATE_LIMIT_WAITS_MS[attempt - 1]!, signal);
            continue;
          }
          throw new ProviderFailure('model', failure.kind, failure.possiblyCharged, attempt, failure.httpStatus);
        }
      }
    },
  };
}
