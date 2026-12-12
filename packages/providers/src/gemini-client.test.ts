import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderFailure, type ModelRequest } from '@research-service/shared';
import { createGeminiClient, modelCostUsd, modelTimeoutMs, modelWorstCaseUsd } from './gemini-client.ts';
import { modelPriceAt } from './prices.ts';
import type { Clock } from './pacer.ts';
import { createScriptedModel } from './scripted-model.ts';

type Reply = { status: number; body: unknown } | 'hang';

let server: Server;
let baseUrl: string;
let replies: Reply[];
let bodies: Record<string, unknown>[];
let paths: string[];

beforeEach(async () => {
  replies = [];
  bodies = [];
  paths = [];
  server = createServer((req, res) => {
    let text = '';
    req.on('data', (c: Buffer) => (text += c.toString('utf8')));
    req.on('end', () => {
      paths.push(req.url ?? '');
      bodies.push(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      const reply = replies.shift() ?? { status: 500, body: { error: { code: 500, message: 'no reply scripted', status: 'INTERNAL' } } };
      if (reply === 'hang') return;
      res.writeHead(reply.status, { 'content-type': 'application/json' }).end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const ok = (text: string) => ({
  status: 200,
  body: {
    candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 300, thoughtsTokenCount: 500, totalTokenCount: 2000 },
    modelVersion: 'gemini-3.8-flash-001',
  },
});
const apiError = (status: number) => ({ status, body: { error: { code: status, message: `fake ${status}`, status: 'X' } } });

function client(timeoutMs?: number) {
  const waits: number[] = [];
  const clock: Clock = { now: () => Date.now(), sleep: async (ms) => void waits.push(ms) };
  const model = createGeminiClient({
    model: 'gemini-3.8-flash',
    sdk: { apiKey: 'test-key', httpOptions: { baseUrl } },
    clock,
    ...(timeoutMs ? { timeoutMsFor: () => timeoutMs } : {}),
  });
  return { model, waits };
}

const request: ModelRequest = { system: 'You plan searches.', prompt: 'Question: does X work?', maxOutputTokens: 2000, responseSchema: { type: 'object' }, thinkingLevel: 'low' };
const never = new AbortController().signal;

async function failureOf(p: Promise<unknown>): Promise<ProviderFailure> {
  const e = await p.then(() => undefined, (x: unknown) => x);
  expect(e).toBeInstanceOf(ProviderFailure);
  return e as ProviderFailure;
}

describe('gemini client against a fake endpoint, through the real @google/genai', () => {
  it('sends the system prompt, token limit and JSON schema, and reads text, usage and cost', async () => {
    replies.push(ok('{"plan":[]}'));
    const r = await client().model.generate(request, never);
    expect(r.text).toBe('{"plan":[]}');
    expect(r.usage).toEqual({ inputTokens: 1200, outputTokens: 300, thoughtsTokens: 500 });
    const price = modelPriceAt(Date.now());
    expect(r.costUsd).toBeCloseTo(1200 * price.inputPerToken + 800 * price.outputPerToken, 12);
    expect(r.modelVersion).toBe('gemini-3.8-flash-001');
    expect(paths[0]).toContain('gemini-3.8-flash:generateContent');
    const config = bodies[0]!.generationConfig as Record<string, unknown>;
    expect(config.maxOutputTokens).toBe(2000);
    expect(config.responseMimeType).toBe('application/json');
    expect(config.responseJsonSchema).toEqual({ type: 'object' });
    expect(config.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(JSON.stringify(bodies[0]!.systemInstruction)).toContain('You plan searches.');
  });

  it('retries a 429 for free, then answers', async () => {
    replies.push(apiError(429), ok('fine'));
    const { model, waits } = client();
    const r = await model.generate(request, never);
    expect([r.text, r.attempts]).toEqual(['fine', 2]);
    expect(waits).toEqual([5000]);
  });

  it.each([
    [500, 'server', true],
    [503, 'server', true],
    [504, 'timeout', true],
    [400, 'rejected', false],
    [403, 'rejected', false],
  ] as const)('HTTP %i fails at once as %s (possibly charged: %s)', async (status, kind, possiblyCharged) => {
    replies.push(apiError(status), ok('never reached'));
    const f = await failureOf(client().model.generate(request, never));
    expect([f.kind, f.possiblyCharged, f.attempts, f.httpStatus]).toEqual([kind, possiblyCharged, 1, status]);
    expect(paths).toHaveLength(1);
  });

  it('cuts a hung call at its timeout, as possibly charged', async () => {
    replies.push('hang');
    const f = await failureOf(client(300).model.generate(request, never));
    expect([f.kind, f.possiblyCharged]).toEqual(['timeout', true]);
  });

  it('stops when the task aborts, with the task\'s reason', async () => {
    replies.push('hang');
    const abort = new AbortController();
    const pending = client().model.generate(request, abort.signal);
    setTimeout(() => abort.abort(new Error('shutting down')), 50);
    await expect(pending).rejects.toThrow('shutting down');
  });
});

describe('model prices and limits', () => {
  it('gives longer answers more time, never under 60 s', () => {
    expect(modelTimeoutMs(1000)).toBe(60_000);
    expect(modelTimeoutMs(8000)).toBe(110_000);
  });

  it('reserves at the standard price, and bills thinking as output', () => {
    const worst = modelWorstCaseUsd({ system: 'x'.repeat(300), prompt: 'y'.repeat(2700), maxOutputTokens: 1000 });
    expect(worst).toBeCloseTo(1000 * 1.5e-6 + 1000 * 7.5e-6, 12);
    expect(modelCostUsd({ inputTokens: 1000, outputTokens: 400, thoughtsTokens: 600 }, Date.UTC(2027, 0, 1))).toBeCloseTo(worst, 12);
  });

  it('records the introductory price through 31 December 2026 and the standard price from 1 January 2027', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 500_000, thoughtsTokens: 500_000 };
    expect(modelCostUsd(usage, Date.UTC(2026, 11, 31, 23, 59, 59))).toBeCloseTo(0.75 + 3.75, 9);
    expect(modelCostUsd(usage, Date.UTC(2027, 0, 1))).toBeCloseTo(1.5 + 7.5, 9);
  });
});

describe('scripted model', () => {
  it('answers in order, records the calls, and throws scripted failures', async () => {
    const model = createScriptedModel([{ json: { plan: [] } }, { failure: new ProviderFailure('model', 'server', true, 1, 500) }]);
    const closed = { ...request, responseSchema: { type: 'object', additionalProperties: false } };
    const r = await model.generate(closed, never);
    expect(r.text).toBe('{"plan":[]}');
    expect(r.costUsd).toBeGreaterThan(0);
    await expect(model.generate(closed, never)).rejects.toMatchObject({ kind: 'server' });
    expect(model.calls).toHaveLength(2);
  });
});
