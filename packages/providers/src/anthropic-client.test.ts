import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderFailure, type ModelRequest } from '@research-service/shared';
import { listenForFetch } from './listen.ts';
import { meterScope } from './metering.ts';
import { ANTHROPIC_MODEL, anthropicSchemaProblems, createAnthropicClient, haikuCostUsd, haikuInputTokensBound, haikuWorstCaseUsd, HAIKU_CHARS_PER_TOKEN, MODEL_PRICING, modelPricing, modelWorstCaseUsd } from './anthropic-client.ts';
import type { Clock } from './pacer.ts';

type Reply = { status: number; body: unknown; headers?: Record<string, string> } | 'hang' | 'reset';

let server: Server;
let baseURL: string;
let replies: Reply[];
let bodies: Record<string, unknown>[];

beforeEach(async () => {
  replies = [];
  bodies = [];
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (c: Buffer) => (text += c.toString('utf8')));
    req.on('end', () => {
      bodies.push(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      const reply = replies.shift() ?? { status: 500, body: { type: 'error', error: { type: 'api_error', message: 'no reply scripted' } } };
      if (reply === 'hang') return;
      if (reply === 'reset') return void req.socket.destroy();
      res.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers }).end(JSON.stringify(reply.body));
    });
  });
  // The SDK calls with fetch(), which refuses some ports a free-port request can return.
  baseURL = `http://127.0.0.1:${await listenForFetch(server)}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const message = (text: string, stop_reason = 'end_turn', usage = { input_tokens: 1200, output_tokens: 800, output_tokens_details: { thinking_tokens: 500 } }) => ({
  status: 200,
  body: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text }], stop_reason, stop_sequence: null, usage },
});
const apiError = (status: number, type: string, headers?: Record<string, string>) => ({
  status,
  body: { type: 'error', error: { type, message: `fake ${status}` } },
  ...(headers ? { headers } : {}),
});

function client(timeoutMs?: number) {
  const waits: number[] = [];
  const clock: Clock = { now: () => Date.now(), sleep: async (ms) => void waits.push(ms) };
  const model = createAnthropicClient({ apiKey: 'test-key', baseURL, clock, ...(timeoutMs ? { timeoutMsFor: () => timeoutMs } : {}) });
  return { model, waits };
}

const request: ModelRequest = { system: 'You plan searches.', prompt: 'Question: does X work?', maxOutputTokens: 2000, responseSchema: { type: 'object', additionalProperties: false }, thinkingLevel: 'low' };
const never = new AbortController().signal;

async function failureOf(p: Promise<unknown>): Promise<ProviderFailure> {
  const e = await p.then(() => undefined, (x: unknown) => x);
  expect(e).toBeInstanceOf(ProviderFailure);
  return e as ProviderFailure;
}

describe('anthropic client against a fake endpoint, through the real SDK', () => {
  it('sends the model, limits, schema and effort, and nothing the model rejects', async () => {
    replies.push(message('{"plan":[]}'));
    const r = await client().model.generate({ ...request, temperature: 0.2 }, never);
    expect(r.text).toBe('{"plan":[]}');
    const body = bodies[0]!;
    expect(body).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 2000,
      system: 'You plan searches.',
      messages: [{ role: 'user', content: 'Question: does X work?' }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: { type: 'object', additionalProperties: false } } },
    });
    expect(body).not.toHaveProperty('temperature');
    expect(body).not.toHaveProperty('thinking');
  });

  it('a connection cut after the request was sent is a network failure that may have cost money, and says why', async () => {
    replies.push('reset');
    const f = await failureOf(client().model.generate(request, never));
    expect([f.kind, f.possiblyCharged, f.attempts]).toEqual(['network', true, 1]);
    expect(f.code).toMatch(/^(ECONNRESET|UND_ERR_SOCKET|EPIPE)$/);
  });

  it('turns thinking off for minimal, and sends no output_config when nothing is asked', async () => {
    replies.push(message('a'), message('b'));
    await client().model.generate({ ...request, thinkingLevel: 'minimal', responseSchema: undefined }, never);
    await client().model.generate({ system: 's', prompt: 'p', maxOutputTokens: 100 }, never);
    expect(bodies[0]).toMatchObject({ thinking: { type: 'disabled' }, output_config: { effort: 'low' } });
    expect(bodies[1]).not.toHaveProperty('output_config');
  });

  it('records thinking apart from the answer, and bills both as output', async () => {
    replies.push(message('ok'));
    const r = await client().model.generate(request, never);
    expect(r.usage).toEqual({ inputTokens: 1200, outputTokens: 300, thoughtsTokens: 500 });
    expect(r.costUsd).toBeCloseTo(1200 * 0.1e-6 + 800 * 0.5e-6, 12);
    expect(r.modelVersion).toBe('claude-haiku-5-5');
  });

  it('treats a cut-off answer as a billed failure, not a result', async () => {
    replies.push(message('{"pla', 'max_tokens'));
    const f = await failureOf(client().model.generate(request, never));
    expect([f.kind, f.possiblyCharged, f.code]).toEqual(['truncated', false, 'max_tokens']);
    expect(f.costUsd).toBeGreaterThan(0);
  });

  it('treats a refusal (HTTP 200) as a billed failure of its own', async () => {
    replies.push(message('', 'refusal'));
    const f = await failureOf(client().model.generate(request, never));
    expect([f.kind, f.httpStatus, f.costUsd! > 0]).toEqual(['refused', 200, true]);
  });

  it('retries 429 after retry-after and 529 after its own wait, both for free', async () => {
    replies.push(apiError(429, 'rate_limit_error', { 'retry-after': '3' }), apiError(529, 'overloaded_error'), message('fine'));
    const { model, waits } = client();
    const r = await model.generate(request, never);
    expect([r.text, r.attempts]).toEqual(['fine', 3]);
    expect(waits).toEqual([3000, 10_000]);
  });

  it('gives up on a spend-cap 429 (no retry-after) after three tries, as not charged', async () => {
    replies.push(apiError(429, 'rate_limit_error'), apiError(429, 'rate_limit_error'), apiError(429, 'rate_limit_error'));
    const f = await failureOf(client().model.generate(request, never));
    expect([f.kind, f.possiblyCharged, f.attempts]).toEqual(['rate_limited', false, 3]);
  });

  it.each([
    [500, 'api_error', 'server', true],
    [503, 'api_error', 'server', true],
    [504, 'timeout_error', 'timeout', true],
    [400, 'invalid_request_error', 'rejected', false],
    [401, 'authentication_error', 'rejected', false],
    [402, 'billing_error', 'out_of_credit', false],
  ] as const)('HTTP %i (%s) fails at once as %s (possibly charged: %s)', async (status, type, kind, possiblyCharged) => {
    replies.push(apiError(status, type), message('never reached'));
    const f = await failureOf(client().model.generate(request, never));
    // The code is in the comparison so that a mismatch names the cause (e.g. a network failure's ECONNRESET).
    expect([f.kind, f.possiblyCharged, f.attempts, f.httpStatus, f.code]).toEqual([kind, possiblyCharged, 1, status, undefined]);
    expect(bodies).toHaveLength(1);
  });

  it('cuts a hung call at its timeout, as possibly charged', async () => {
    replies.push('hang');
    const f = await failureOf(client(300).model.generate(request, never));
    expect([f.kind, f.possiblyCharged]).toEqual(['timeout', true]);
  });

  it('records a receipt per call: the message id and request id on an answer, the request id on a final failure', async () => {
    replies.push({ ...message('{"plan":[]}'), headers: { 'request-id': 'req_ok' } });
    const ok = meterScope();
    await ok.run(() => client().model.generate(request, never));
    expect(ok.receipts).toEqual([{ provider: 'anthropic', id: 'msg_1', requestId: 'req_ok', costUsd: expect.any(Number), ms: expect.any(Number), attempts: 1, outcome: 'ok' }]);

    replies.push(apiError(500, 'api_error', { 'request-id': 'req_bad' }));
    const bad = meterScope();
    await failureOf(bad.run(() => client().model.generate(request, never)));
    expect(bad.receipts).toEqual([{ provider: 'anthropic', requestId: 'req_bad', ms: expect.any(Number), attempts: 1, outcome: 'failed' }]);
  });

  it('stops when the task aborts, with the task\'s reason', async () => {
    replies.push('hang');
    const abort = new AbortController();
    const pending = client().model.generate(request, abort.signal);
    setTimeout(() => abort.abort(new Error('shutting down')), 50);
    await expect(pending).rejects.toThrow('shutting down');
  });
});

describe('schemas Anthropic refuses', () => {
  it('names each problem with its path, and passes a closed schema', () => {
    const bad = { type: 'object', properties: { items: { type: 'array', maxItems: 3, items: { type: 'object', properties: { n: { type: 'integer', minimum: 1 } } } } } };
    expect(anthropicSchemaProblems(bad)).toEqual([
      '$: an object needs additionalProperties: false',
      '$.properties.items: maxItems is not supported',
      '$.properties.items.items: an object needs additionalProperties: false',
      '$.properties.items.items.properties.n: minimum on an integer is not supported',
    ]);
    expect(anthropicSchemaProblems({ type: 'object', additionalProperties: false, properties: { a: { type: 'string' } } })).toEqual([]);
  });

  it('fails a refused schema before calling, as a free rejection', async () => {
    const f = await failureOf(client().model.generate({ ...request, responseSchema: { type: 'object' } }, never));
    expect([f.kind, f.possiblyCharged, f.httpStatus]).toEqual(['rejected', false, 400]);
    expect(f.code).toContain('additionalProperties');
    expect(bodies).toHaveLength(0);
  });
});

describe('Haiku 5.5 prices', () => {
  it('keeps the characters-per-token bound below every ratio measured on saved Valyu text', () => {
    // measurements/haiku-chars-per-token.json is written by scripts/count-tokens.mjs (Anthropic's free token counter).
    const record = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'measurements', 'haiku-chars-per-token.json'), 'utf8')) as { lowestCharsPerToken: number; samples: { charsPerToken: number }[] };
    expect(record.samples.length).toBeGreaterThanOrEqual(10);
    expect(Math.min(...record.samples.map((s) => s.charsPerToken))).toBe(record.lowestCharsPerToken);
    expect(HAIKU_CHARS_PER_TOKEN).toBeLessThan(record.lowestCharsPerToken);
  });

  it('reserves input at the measured characters-per-token bound and every output token', () => {
    const worst = haikuWorstCaseUsd({ system: 'x'.repeat(180), prompt: 'y'.repeat(1620), maxOutputTokens: 1000 });
    expect(HAIKU_CHARS_PER_TOKEN).toBe(1.8);
    expect(worst).toBeCloseTo((1000 + 50) * 0.1e-6 + 1000 * 0.5e-6, 12);
  });

  it('covers the input a real structured-output call used (270 tokens for 144 characters and a small schema)', () => {
    const schema = { type: 'object', properties: { subQuestions: { type: 'array', items: { type: 'string' } } }, required: ['subQuestions'], additionalProperties: false };
    expect(haikuInputTokensBound({ system: 'x'.repeat(52), prompt: 'y'.repeat(92), maxOutputTokens: 1000, responseSchema: schema })).toBeGreaterThanOrEqual(270);
  });

  it('refuses a model with no prices or token bound, instead of pricing it as Haiku', () => {
    expect(() => createAnthropicClient({ apiKey: 'test', model: 'claude-opus-5-5' })).toThrow(/No prices or token bound for model "claude-opus-5-5"/);
    expect(() => modelPricing('toString')).toThrow(/No prices/);
    const haiku = createAnthropicClient({ apiKey: 'test', model: ANTHROPIC_MODEL });
    const request = { system: 's'.repeat(500), prompt: 'p'.repeat(5000), maxOutputTokens: 2000 };
    expect(haiku.worstCaseUsd(request)).toBe(modelWorstCaseUsd(MODEL_PRICING[ANTHROPIC_MODEL]!, request));
    expect(haiku.worstCaseUsd(request)).toBe(haikuWorstCaseUsd(request));
  });

  it('charges a prompt over 100,000 tokens the higher price on all of it', () => {
    const usage = { outputTokens: 1000, thoughtsTokens: 0 };
    expect(haikuCostUsd({ ...usage, inputTokens: 100_000 })).toBeCloseTo(100_000 * 0.1e-6 + 1000 * 0.5e-6, 12);
    expect(haikuCostUsd({ ...usage, inputTokens: 100_001 })).toBeCloseTo(100_001 * 0.5e-6 + 1000 * 2.5e-6, 12);
    expect(haikuWorstCaseUsd({ system: '', prompt: 'x'.repeat(200_000), maxOutputTokens: 1000 })).toBeCloseTo((111_112 + 50) * 0.5e-6 + 1000 * 2.5e-6, 9);
  });
});
