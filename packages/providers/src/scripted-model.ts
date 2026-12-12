// A model that answers from a script, for tests and the evals' free runs. It costs nothing real, but reports
// usage and cost at Claude Haiku's prices, as the real client does, so budget tests see realistic numbers.
import type { CostLine, ModelClient, ModelRequest, ModelResponse, ProviderFailure } from '@research-service/shared';
import { assertAnthropicSchema, haikuCostLines, haikuCostUsd, haikuWorstCaseUsd } from './anthropic-client.ts';
import { recordCostLines, recordReceipt } from './metering.ts';

/** How a scripted model prices its calls: by default, like the model in use. */
export interface ScriptedPricing {
  worstCaseUsd(request: ModelRequest): number;
  costUsd(usage: ModelResponse['usage']): number;
  costLines(usage: ModelResponse['usage'], model: string): CostLine[];
}

export const HAIKU_PRICING: ScriptedPricing = { worstCaseUsd: haikuWorstCaseUsd, costUsd: haikuCostUsd, costLines: haikuCostLines };

export interface ScriptedReply {
  /** The answer's text. Give `json` instead to have it serialised. */
  text?: string;
  json?: unknown;
  /** Defaults: input = prompt characters / 4, output = answer characters / 4, no thinking. */
  usage?: Partial<ModelResponse['usage']>;
  /**
   * Throw this instead of answering. A billed failure (a cut-off or refused answer) given with `usage` records that
   * usage's cost lines first, as the real client does; give the failure the matching cost (pricing.costUsd(usage)).
   */
  failure?: ProviderFailure;
  delayMs?: number;
}

export type Script = ScriptedReply[] | ((request: ModelRequest, index: number) => ScriptedReply);

export interface ScriptedModel extends ModelClient {
  calls: ModelRequest[];
}

export function createScriptedModel(script: Script, pricing: ScriptedPricing = HAIKU_PRICING): ScriptedModel {
  const calls: ModelRequest[] = [];
  return {
    calls,
    worstCaseUsd: (request) => pricing.worstCaseUsd(request),
    costLines: (usage, model) => pricing.costLines(usage, model),
    async generate(request, signal) {
      signal.throwIfAborted();
      // A schema the real model would refuse fails here too, so tests catch it before a real call does.
      assertAnthropicSchema(request.responseSchema);
      const index = calls.length;
      calls.push(request);
      const reply = Array.isArray(script) ? script[index] : script(request, index);
      if (!reply) throw new Error(`scripted model has no reply for call ${index}`);
      if (reply.delayMs) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, reply.delayMs);
          signal.addEventListener('abort', () => (clearTimeout(timer), reject(signal.reason)), { once: true });
        });
      }
      if (reply.failure) {
        const f = reply.failure;
        const outcome = f.kind === 'truncated' ? 'truncated' : f.kind === 'refused' ? 'refused' : 'failed';
        if (f.costUsd !== undefined && reply.usage) {
          recordCostLines(pricing.costLines({ inputTokens: 0, outputTokens: 0, thoughtsTokens: 0, ...reply.usage }, 'scripted'));
        }
        recordReceipt({ provider: 'scripted', id: `scripted-${index}`, ...(f.costUsd !== undefined ? { costUsd: f.costUsd } : {}), ms: 0, attempts: 1, outcome });
        throw f;
      }
      const text = reply.text ?? JSON.stringify(reply.json ?? '');
      const usage = {
        inputTokens: reply.usage?.inputTokens ?? Math.ceil((request.system.length + request.prompt.length) / 4),
        outputTokens: reply.usage?.outputTokens ?? Math.ceil(text.length / 4),
        thoughtsTokens: reply.usage?.thoughtsTokens ?? 0,
      };
      recordCostLines(pricing.costLines(usage, 'scripted'));
      recordReceipt({ provider: 'scripted', id: `scripted-${index}`, costUsd: pricing.costUsd(usage), ms: 0, attempts: 1, outcome: 'ok' });
      return { text, usage, modelVersion: 'scripted', costUsd: pricing.costUsd(usage), ms: reply.delayMs ?? 0, attempts: 1 };
    },
  };
}
