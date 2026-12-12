/* eslint-disable no-console -- a command-line script: its printed lines are task ids and counts */
// Summarises the live worker_crash checks the platform ran on the deployed service, from their exported files:
// each task's GET /tasks view, all ledgers (steps.json) and the check script's log. Counts and ids only.
//   node --conditions=source src/run/crash-checks.ts --dir <handoff crash folder> --out <file.json>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TaskView } from '@research-service/shared';

type Step = { kind: string; owner?: string; receipts?: unknown[] };

export function summarise(dir: string) {
  const steps = JSON.parse(readFileSync(join(dir, 'steps.json'), 'utf8')) as Record<string, Step[] | { steps: Step[] }>;
  return readdirSync(dir).filter((f) => f.endsWith('.view.json')).sort().map((f) => {
    const id = f.slice(0, -'.view.json'.length);
    const view = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { status: string; outcome?: string; simulated?: boolean; options?: { simulateFailure?: string }; cost: { possiblyChargedUsd: number } };
    const s = steps[id];
    const ledger = (Array.isArray(s) ? s : s?.steps) ?? [];
    const log = readFileSync(join(dir, `${id}.check.log`), 'utf8');
    return {
      taskId: id,
      viewValid: TaskView.safeParse(view).success,
      simulateFailure: view.options?.simulateFailure ?? null,
      status: view.status, outcome: view.outcome ?? null,
      generations: [...new Set(ledger.map((x) => x.owner).filter(Boolean))].length,
      paidStepsWithoutReceipt: ledger.filter((x) => x.kind !== 'code' && !(x.receipts ?? []).length).length,
      possiblyChargedUsd: view.cost.possiblyChargedUsd,
      checkPassed: /== Crash check passed for task/.test(log),
    };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const flag = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const dir = flag('--dir'), out = flag('--out');
  if (!dir || !out) throw new Error('usage: --dir <crash folder> --out <file.json>');
  const rows = summarise(dir);
  writeFileSync(out, JSON.stringify(rows, null, 1) + '\n');
  for (const r of rows) console.log(JSON.stringify(r));
}
