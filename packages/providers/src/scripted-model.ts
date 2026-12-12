// A model that answers from a script, for tests and the evals' free runs. It costs nothing real, but reports
// usage and cost the same way the Gemini client does, so budget tests see realistic numbers.
import type { ModelClient, ModelRequest, ModelResponse, ProviderFailure } from '@research-service/shared';
import { modelCostUsd, modelWorstCaseUsd } from './gemini-client.ts';

export interface ScriptedReply {
  /** The answer's text. Give `json` instead to have it serialised. */
  text?: string;
  json?: unknown;
  /** Defaults: input = prompt characters / 4, output = answer characters / 4, no thinking. */
  usage?: Partial<ModelResponse['usage']>;
  /** Throw this instead of answering. */
  failure?: ProviderFailure;
  delayMs?: number;
}

export type Script = ScriptedReply[] | ((request: ModelRequest, index: number) => ScriptedReply);

export interface ScriptedModel extends ModelClient {
  calls: ModelRequest[];
}

export function createScriptedModel(script: Script): ScriptedModel {
  const calls: ModelRequest[] = [];
  return {
    calls,
    worstCaseUsd: modelWorstCaseUsd,
    async generate(request, signal) {
      signal.throwIfAborted();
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
      if (reply.failure) throw reply.failure;
      const text = reply.text ?? JSON.stringify(reply.json ?? '');
      const usage = {
        inputTokens: reply.usage?.inputTokens ?? Math.ceil((request.system.length + request.prompt.length) / 4),
        outputTokens: reply.usage?.outputTokens ?? Math.ceil(text.length / 4),
        thoughtsTokens: reply.usage?.thoughtsTokens ?? 0,
      };
      return { text, usage, modelVersion: 'scripted', costUsd: modelCostUsd(usage, Date.now()), ms: reply.delayMs ?? 0, attempts: 1 };
    },
  };
}
