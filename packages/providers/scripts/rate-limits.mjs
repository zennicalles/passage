// Reads our key's Anthropic rate limits from the headers of one minimal real call (a one-word prompt, 1 output
// token: about $0.000002), and writes them to a dated record. The free token counter does not send these headers.
//   node --env-file=<path to .env> packages/providers/scripts/rate-limits.mjs packages/providers/measurements/anthropic-rate-limits.json
import Anthropic from '@anthropic-ai/sdk';
import { writeFileSync } from 'node:fs';
import { commitGuard } from '../../../scripts/commit-guard.mjs';

const { label: commit } = commitGuard({ paths: ['packages/providers/scripts'] });
const out = process.argv[2];
if (!out) {
  process.stderr.write('Give the output path.\n');
  process.exit(1);
}

const client = new Anthropic({ maxRetries: 0 });
const { data, response } = await client.messages
  .create({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] })
  .withResponse();

// Only the limit values: "remaining" and "reset" describe this one moment, not the key.
const limits = {};
for (const [name, value] of response.headers) {
  if (/^anthropic-ratelimit-.*-limit$/.test(name)) limits[name.replace('anthropic-ratelimit-', '')] = Number(value);
}
const record = { model: data.model, commit, readAt: new Date().toISOString(), limitsPerMinute: limits, usage: data.usage };
writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(limits)}\n`);
