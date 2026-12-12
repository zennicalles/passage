/* eslint-disable no-console -- a command-line measurement: what it prints is its result */
/* global fetch */
// Writes infra/measurements/cloud-run.json, a dated record of what a warm api instance costs and how long a cold one
// takes to start, so the README's figures are read from a saved measurement:
//   - Cloud Run's idle minimum-instance prices (request-based billing), from Google's Cloud Billing catalogue;
//   - the api's CPU and memory as deployed now;
//   - every api instance start in the logs since a date: the log time of "Starting new instance" and of the same
//     instance's "api listening" line (matched by instance id), with the revision and why it started.
//   node infra/measure-cloud-run.mjs [since, default 2026-12-11T00:00:00Z]
// The project comes from GCP_PROJECT or the gcloud configuration GCP_CONFIG (default "valyu"), as in config.sh.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const since = process.argv[2] ?? '2026-12-11T00:00:00Z';
if (!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(since)) throw new Error('since must be a UTC time such as 2026-12-11T00:00:00Z');
const env = {
  ...process.env,
  CLOUDSDK_ACTIVE_CONFIG_NAME: process.env.GCP_CONFIG ?? 'valyu',
  CLOUDSDK_CORE_DISABLE_PROMPTS: '1',
  ...(process.env.GCP_PROJECT ? { CLOUDSDK_CORE_PROJECT: process.env.GCP_PROJECT } : {}),
};
// gcloud is a .cmd file on Windows, so it runs through the shell; every argument here is fixed or checked above.
const gcloud = (args) => execFileSync('gcloud', args, { env, shell: true, maxBuffer: 1 << 28, encoding: 'utf8' }).trim();
const region = process.env.GCP_REGION ?? 'europe-west1';

// 1. Prices: the catalogue's Cloud Run SKUs for an idle minimum instance under request-based billing.
const token = gcloud(['auth', 'print-access-token']);
const billing = async (path) => {
  const res = await fetch(`https://cloudbilling.googleapis.com/v1/${path}`, { headers: { authorization: `Bearer ${token}` } });
  const body = await res.json();
  if (body.error) throw new Error(`Cloud Billing catalogue: ${body.error.message}`);
  return body;
};
const run = (await billing('services?pageSize=5000')).services.find((s) => s.displayName === 'Cloud Run');
const skus = [];
for (let page = ''; ; ) {
  const r = await billing(`${run.name}/skus?pageSize=5000&currencyCode=USD${page ? `&pageToken=${page}` : ''}`);
  skus.push(...(r.skus ?? []));
  if (!(page = r.nextPageToken ?? '')) break;
}
const price = (description) => {
  const sku = skus.find((s) => s.description === description);
  if (!sku) throw new Error(`no SKU "${description}" in the catalogue`);
  const p = sku.pricingInfo[0].pricingExpression;
  const rate = p.tieredRates.at(-1).unitPrice;
  return { sku: sku.skuId, description, unit: p.usageUnitDescription, usd: Number(rate.units ?? 0) + rate.nanos / 1e9, regions: sku.serviceRegions };
};
const prices = {
  idleCpu: price('Services Min Instance CPU (Request-based billing)'),
  idleMemory: price('Services Min Instance Memory (Request-based billing)'),
};

// 2. The api as deployed.
const service = JSON.parse(gcloud(['run', 'services', 'describe', 'api', `--region=${region}`, '--format=json']));
const container = service.spec.template.spec.containers[0];
const memory = container.resources.limits.memory;
const deployed = {
  revision: service.status.latestReadyRevisionName,
  cpu: Number(container.resources.limits.cpu),
  memory,
  memoryGiB: memory.endsWith('Mi') ? Number(memory.slice(0, -2)) / 1024 : memory.endsWith('Gi') ? Number(memory.slice(0, -2)) : NaN,
  minInstances: Number(service.spec.template.metadata.annotations?.['autoscaling.knative.dev/minScale'] ?? 0),
};

// 3. Cold starts: each instance's start and its "api listening" line, matched by instance id.
const filter = `resource.type="cloud_run_revision" AND resource.labels.service_name="api" AND timestamp>="${since}" AND (textPayload:"Starting new instance" OR jsonPayload.message="api listening")`;
const entries = JSON.parse(gcloud(['logging', 'read', `"${filter.replaceAll('"', '\\"')}"`, '--format=json', '--order=asc', '--limit=10000']));
const byInstance = new Map();
for (const e of entries) {
  const id = e.labels?.instanceId;
  if (!id) continue;
  const at = byInstance.get(id) ?? { revision: e.resource.labels.revision_name };
  if (e.textPayload?.startsWith('Starting new instance')) Object.assign(at, { startedAt: e.timestamp, reason: e.labels.scaling_reason ?? null });
  else at.listeningAt = e.timestamp;
  byInstance.set(id, at);
}
const starts = [...byInstance.values()]
  .filter((s) => s.startedAt && s.listeningAt)
  .map((s) => ({ ...s, seconds: Math.round((Date.parse(s.listeningAt) - Date.parse(s.startedAt)) / 10) / 100 }))
  .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
const summary = (list) => {
  const secs = list.map((s) => s.seconds).sort((a, b) => a - b);
  return { count: secs.length, medianSeconds: secs.length ? secs[Math.floor((secs.length - 1) / 2)] : null, minSeconds: secs[0] ?? null, maxSeconds: secs.at(-1) ?? null };
};
// A visitor meets an AUTOSCALING start (no instance was running); a DEPLOYMENT_ROLLOUT start happens during a deploy.
const visitorStarts = summary(starts.filter((s) => s.reason === 'AUTOSCALING'));

const perSecond = deployed.cpu * prices.idleCpu.usd + deployed.memoryGiB * prices.idleMemory.usd;
const record = {
  readAt: new Date().toISOString(),
  what: 'Cloud Run api: idle minimum-instance price (request-based billing, list price, before any free tier) and cold starts',
  prices,
  deployed,
  warmInstanceUsd: { perSecond, perDay: perSecond * 86_400, per30Days: perSecond * 86_400 * 30 },
  coldStarts: {
    since,
    measured: 'log time of "Starting new instance" to the same instance\'s "api listening"; the first request then still has to be served',
    all: summary(starts),
    autoscaling: visitorStarts,
    starts,
  },
};
const out = join(dirname(fileURLToPath(import.meta.url)), 'measurements', 'cloud-run.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
const line = (x) => `${x.count} starts, median ${x.medianSeconds} s (${x.minSeconds}-${x.maxSeconds} s)`;
console.log(`${out}: one warm instance $${record.warmInstanceUsd.perDay.toFixed(2)} a day; autoscaling ${line(visitorStarts)}; all ${line(record.coldStarts.all)}`);
