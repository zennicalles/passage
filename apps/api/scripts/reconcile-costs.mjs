// Reconcile ledger steps against the providers' receipts on them.
// Usage: node apps/api/scripts/reconcile-costs.mjs <steps.json> [tasks.json]
// Checks the receipts the providers returned (kept on each ledger step) against what the ledger charged: every
// finished step equals its receipt and fits its reservation, no Valyu transaction id appears twice, and attempts
// with no receipt are counted (a call cut by a hard kill leaves none). Exits 1 if any check fails.
// steps.json: { taskId: step[] } | [{ taskId, steps: step[] }] | [{ taskId, ...step }]
import { readFileSync } from 'node:fs';

const raw = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const byTask = new Map();
const add = (id, step) => byTask.set(id, [...(byTask.get(id) ?? []), step]);
if (Array.isArray(raw)) {
  for (const r of raw) {
    if (Array.isArray(r.steps)) r.steps.forEach((s) => add(r.taskId ?? r.id, s));
    else add(r.taskId, r);
  }
} else {
  for (const [id, steps] of Object.entries(raw)) (Array.isArray(steps) ? steps : steps.steps).forEach((s) => add(id, s));
}
const tasksRaw = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : undefined;
const tasks = new Map((Array.isArray(tasksRaw) ? tasksRaw : tasksRaw?.tasks ?? []).map((t) => [t.id ?? t.taskId, t]));

const near = (a, b) => Math.abs(a - b) <= 1e-9 + 1e-6 * Math.max(Math.abs(a), Math.abs(b));
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const pct = (xs, p) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : NaN);
const say = (line) => process.stdout.write(`${line}\n`);
const usd = (x) => `$${x.toFixed(5)}`;

const problems = [];
const txIds = new Map();
const ratios = { valyu: [], anthropic: [] };
const totals = { valyu: 0, anthropic: 0, other: 0 };
let steps = 0, paid = 0, withReceipts = 0, lostReceipts = 0;

for (const [taskId, list] of byTask) {
  let stepSpent = 0;
  for (const s of list) {
    steps++;
    const receipts = s.receipts ?? [];
    if (!s.kind || s.kind === 'code') continue;
    paid++;
    if (receipts.length) withReceipts++;
    for (const r of receipts) {
      totals[r.provider in totals ? r.provider : 'other'] += r.costUsd ?? 0;
      if (r.provider === 'valyu' && r.id) {
        if (txIds.has(r.id)) problems.push(`Valyu tx ${r.id} on ${txIds.get(r.id)} and ${taskId}/${s.key}`);
        txIds.set(r.id, `${taskId}/${s.key}`);
      }
    }
    if (s.status === 'done') {
      stepSpent += s.costUsd ?? 0;
      const last = receipts.at(-1);
      if (!last) problems.push(`${taskId}/${s.key}: done but no receipt`);
      else if (last.costUsd !== undefined && !near(last.costUsd, s.costUsd ?? 0)) problems.push(`${taskId}/${s.key}: step cost ${usd(s.costUsd ?? 0)} vs its receipt ${usd(last.costUsd)}`);
      if (s.reservationUsd !== undefined && (s.costUsd ?? 0) > s.reservationUsd + 1e-12) problems.push(`${taskId}/${s.key}: charged ${usd(s.costUsd)} over its reservation ${usd(s.reservationUsd)}`);
      if (s.reservationUsd && s.costUsd) (ratios[last?.provider] ?? []).push(s.reservationUsd / s.costUsd);
    }
    const answered = receipts.length;
    if ((s.attempt ?? 1) > answered) lostReceipts += s.attempt - answered;
  }
  const t = tasks.get(taskId);
  if (t) {
    const spent = t.budget?.spentUsd ?? t.cost?.spentUsd;
    const ledgerSpent = sum(list.flatMap((s) => (s.receipts ?? []).map((r) => r.costUsd ?? 0)));
    if (spent !== undefined) say(`${taskId}: task spent ${usd(spent)} | receipts ${usd(ledgerSpent)} | done steps ${usd(stepSpent)} | possibly charged ${usd(t.budget?.possiblyChargedUsd ?? t.cost?.possiblyChargedUsd ?? 0)}`);
  }
}

say(`\ntasks ${byTask.size} | steps ${steps} | paid steps ${paid}, with receipts ${withReceipts} | attempts with no receipt (killed or lost) ${lostReceipts}`);
say(`receipts: Valyu ${usd(totals.valyu)} | Anthropic ${usd(totals.anthropic)} | other ${usd(totals.other)} | Valyu tx ids ${txIds.size} (unique)`);
for (const [p, xs] of Object.entries(ratios)) if (xs.length) say(`reserved/charged ${p}: p50 ${pct(xs, 0.5).toFixed(1)}x  p90 ${pct(xs, 0.9).toFixed(1)}x  min ${Math.min(...xs).toFixed(2)}x  max ${Math.max(...xs).toFixed(1)}x  (n=${xs.length})`);
say(problems.length ? `\nPROBLEMS (${problems.length}):\n${problems.join('\n')}` : '\nno problems');
process.exitCode = problems.length ? 1 : 0;
