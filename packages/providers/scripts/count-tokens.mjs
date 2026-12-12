// Measures characters per input token for claude-haiku-5-5 on saved Valyu responses, with Anthropic's free
// token-counting endpoint. The lowest ratio found sets HAIKU_CHARS_PER_TOKEN (anthropic-client.ts), the bound the
// input reservation uses, so it must stay below every ratio printed here.
// Usage, from the repo root: node --env-file=<path to .env> packages/providers/scripts/count-tokens.mjs [out.json]
// Needs ANTHROPIC_API_KEY. Prints counts only, never the key. Costs nothing (token counting is free).
import Anthropic from '@anthropic-ai/sdk';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { commitGuard } from '../../../scripts/commit-guard.mjs';

// The record names the commit whose fixtures and prompts it measured; refuses uncommitted changes to them.
const { label: commit } = commitGuard({ paths: ['packages/research/fixtures/valyu', 'packages/research/src/prompts.ts', 'packages/providers/scripts'] });

const app = join(import.meta.dirname, '..', '..', '..');
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 });

const dir = join(app, 'packages/research/fixtures/valyu');
const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json').slice(0, 14);
const samples = [];
for (const f of files) {
  const body = JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const results = body.results ?? body.response?.results ?? [];
  const text = results.map((r) => (typeof r.content === 'string' ? r.content : JSON.stringify(r.content))).join('\n\n');
  if (text.length > 2000) samples.push({ name: f, text: text.slice(0, 60_000) });
}
samples.push({ name: 'english-instructions', text: readFileSync(join(app, 'packages/research/src/prompts.ts'), 'utf8').slice(0, 30_000) });

const empty = await client.messages.countTokens({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: 'x' }] });
const base = empty.input_tokens - 1;
let worst = Infinity;
const rows = [];
for (const s of samples) {
  const r = await client.messages.countTokens({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: s.text }] });
  const tokens = r.input_tokens - base;
  const ratio = s.text.length / tokens;
  worst = Math.min(worst, ratio);
  rows.push({ sample: s.name, chars: s.text.length, tokens, charsPerToken: Number(ratio.toFixed(3)) });
  process.stdout.write(`${s.name.padEnd(48)} chars ${String(s.text.length).padStart(6)} tokens ${String(tokens).padStart(6)} chars/token ${ratio.toFixed(2)}\n`);
}
process.stdout.write(`overhead tokens per request: ${base}\nlowest chars/token: ${worst.toFixed(2)}\n`);
if (process.argv[2]) {
  const record = { model: 'claude-haiku-5-5', commit, measuredAt: new Date().toISOString(), overheadTokens: base, lowestCharsPerToken: Number(worst.toFixed(3)), samples: rows };
  writeFileSync(process.argv[2], `${JSON.stringify(record, null, 2)}\n`);
}
