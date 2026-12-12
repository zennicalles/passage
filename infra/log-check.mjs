// Check that no secret appears in the project's logs: every log entry since a date is read, and each secret value
// (the Valyu and Anthropic keys, the site access code, each of the api's own keys), and its first 16 characters
// in case one was cut short, is counted. Prints counts only, never a value. Exit 1 if any count is above zero.
//   node infra/log-check.mjs [since, e.g. 2026-12-11T00:00:00Z; default 7 days ago]
// The project comes from GCP_PROJECT or the gcloud configuration GCP_CONFIG (default "valyu"), as in config.sh.
/* eslint-disable no-console -- a command-line check: what it prints is its result */
import { execFileSync } from 'node:child_process';

const since = process.argv[2] ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(since)) throw new Error('since must be a UTC time such as 2026-12-11T00:00:00Z');
const env = {
  ...process.env,
  CLOUDSDK_ACTIVE_CONFIG_NAME: process.env.GCP_CONFIG ?? 'valyu',
  CLOUDSDK_CORE_DISABLE_PROMPTS: '1',
  ...(process.env.GCP_PROJECT ? { CLOUDSDK_CORE_PROJECT: process.env.GCP_PROJECT } : {}),
};
// gcloud is a .cmd file on Windows, so it runs through the shell; every argument here is fixed or checked above.
const gcloud = (args) => execFileSync('gcloud', args, { env, shell: true, maxBuffer: 1 << 30, encoding: 'utf8' });

const secret = (name) => gcloud(['secrets', 'versions', 'access', 'latest', `--secret=${name}`]).trim();
const values = {
  'Valyu key': secret('valyu-api-key'),
  'Anthropic key': secret('anthropic-api-key'),
  'site access code': secret('site-access-code'),
};
for (const [name, value] of Object.entries(JSON.parse(secret('api-keys')))) values[`api key "${name}"`] = value;
for (const [name, value] of Object.entries({ ...values })) values[`${name}, first 16 characters`] = value.slice(0, 16);
for (const [name, value] of Object.entries(values)) if (value.length < 12) throw new Error(`${name}: too short to search for`);

const text = gcloud(['logging', 'read', `"timestamp>=\\"${since}\\""`, '--format=json', '--order=asc', '--limit=500000']);
const entries = JSON.parse(text);
const sources = {};
for (const e of entries) {
  const source = e.resource?.labels?.service_name || e.resource?.type || 'other';
  sources[source] = (sources[source] ?? 0) + 1;
}
console.log(`${entries.length} log entries since ${since} (${entries[0]?.timestamp ?? '-'} to ${entries.at(-1)?.timestamp ?? '-'})`);
console.log(`by source: ${Object.entries(sources).map(([s, n]) => `${s} ${n}`).join(', ')}`);
let total = 0;
for (const [name, value] of Object.entries(values)) {
  const count = text.split(value).length - 1;
  total += count;
  console.log(`${String(count).padStart(4)}  ${name}`);
}
console.log(total === 0 ? 'PASS: no secret in the logs' : 'FAIL: a secret is in the logs');
process.exitCode = total === 0 ? 0 : 1;
