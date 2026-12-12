import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, '..', 'scripts', 'reconcile-costs.mjs');
const dir = mkdtempSync(join(tmpdir(), 'reconcile-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const receipt = (provider: string, id: string, costUsd: number) => ({ provider, id, costUsd, ms: 1, attempts: 1, outcome: 'ok' });
const step = (key: string, kind: string, costUsd: number, reservationUsd: number, receipts: object[], attempt = 1) => ({ key, kind, status: 'done', attempt, costUsd, reservationUsd, receipts });

function reconcile(steps: object) {
  const file = join(dir, `${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify(steps));
  const r = spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout };
}

describe('reconcile-costs: the ledger against the providers\' receipts', () => {
  it('passes when every step equals its receipt and fits its reservation', () => {
    const r = reconcile({ t1: [step('plan-1-00', 'model', 0.002, 0.005, [receipt('anthropic', 'msg_1', 0.002)]), step('search-1-00', 'valyu', 0.003, 0.003, [receipt('valyu', 'tx_1', 0.003)])] });
    expect(r.code).toBe(0);
    expect(r.out).toContain('no problems');
    expect(r.out).toContain('Valyu $0.00300 | Anthropic $0.00200');
  });

  it('fails on a charge over its reservation, a step that differs from its receipt, and a transaction charged twice', () => {
    const r = reconcile({
      t1: [step('search-1-00', 'valyu', 0.003, 0.0025, [receipt('valyu', 'tx_1', 0.003)])],
      t2: [step('search-1-00', 'valyu', 0.004, 0.005, [receipt('valyu', 'tx_1', 0.003)])],
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain('t1/search-1-00: charged $0.00300 over its reservation $0.00250');
    expect(r.out).toContain('t2/search-1-00: step cost $0.00400 vs its receipt $0.00300');
    expect(r.out).toContain('Valyu tx tx_1 on t1/search-1-00 and t2');
  });

  it('counts an attempt with no receipt (a call cut by a hard kill) without calling it a problem', () => {
    const r = reconcile({ t1: [step('write-1-00', 'model', 0.01, 0.02, [receipt('anthropic', 'msg_2', 0.01)], 2)] });
    expect(r.code).toBe(0);
    expect(r.out).toContain('attempts with no receipt (killed or lost) 1');
  });
});
