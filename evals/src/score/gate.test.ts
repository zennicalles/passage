// The $0 rehearsal of the table rules: feed the gate planted faults (a dropped question, a retry counted twice, an
// arm missing its change, a harness fault never rerun) and check it refuses each, and passes a clean run.
import { describe, expect, it } from 'vitest';
import { derangement, gateRows, rowsWithoutChange, TableRefused, type ArmRow, type Plan } from './gate.ts';

type S = { found: number; total: number };
const plan: Plan = {
  questionIds: ['q1', 'q2'],
  arms: [{ id: 'off', model: 'claude-haiku-5-5', followUpRound: false }, { id: 'on', model: 'claude-haiku-5-5', followUpRound: true }],
};
const haiku = { kind: 'model' as const, model: 'claude-haiku-5-5' };
const r1 = { kind: 'valyu' as const, round: 1 }, r2 = { kind: 'valyu' as const, round: 2 };
const row = (arm: string, q: string, extra: Partial<ArmRow<S>> = {}): ArmRow<S> => ({
  questionId: q, arm, attempt: 1, outcome: 'complete', harnessFault: false,
  requests: arm === 'on' ? [haiku, r1, r2] : [haiku, r1], scores: { found: 1, total: 2 }, ...extra,
});
const clean = [row('off', 'q1'), row('off', 'q2'), row('on', 'q1'), row('on', 'q2')];
const zero = () => ({ found: 0, total: 2 });
const refusal = (rows: ArmRow<S>[]) => {
  try {
    gateRows(plan, rows, zero);
  } catch (e) {
    if (e instanceof TableRefused) return e.reasons.join(' | ');
    throw e;
  }
  return 'NOT REFUSED';
};

describe('gateRows', () => {
  it('passes a clean run', () => {
    expect(gateRows(plan, clean, zero).get('on')!.get('q2')).toEqual({ found: 1, total: 2 });
  });
  it('refuses a dropped question', () => {
    expect(refusal(clean.slice(1))).toMatch(/off q1: no row/);
  });
  it('refuses a retry counted twice, and a harness fault left without a rerun', () => {
    expect(refusal([...clean, row('on', 'q1', { attempt: 2 })])).toMatch(/2 scored attempts/);
    expect(refusal([...clean.slice(0, 3), row('on', 'q2', { harnessFault: true, outcome: 'provider_error', scores: null })])).toMatch(/only harness faults/);
  });
  it('refuses an arm whose change never went out, or that went to another model', () => {
    expect(refusal([...clean.slice(0, 2), row('on', 'q1', { requests: [haiku, r1] }), row('on', 'q2')])).toMatch(/on q1: no follow-up search sent/);
    expect(refusal([...clean.slice(0, 3), row('on', 'q2', { requests: [{ kind: 'model', model: 'claude-sonnet-5-5' }, r1, r2] })])).toMatch(/no request to model/);
  });
  it('checks the arms: named-study searches only in "on" (on some question), extra ordinary searches only in "control"', () => {
    const p21: Plan = { questionIds: ['q1', 'q2'], arms: [
      { id: 'off', namedSearch: false, extraSearches: false },
      { id: 'on', namedSearch: true, perArm: true },
      { id: 'control', namedSearch: false, extraSearches: true, perArm: true },
    ] };
    const named = { kind: 'valyu' as const, round: 1, named: true, extra: true }, extra = { kind: 'valyu' as const, round: 1, extra: true };
    const mk = (arm: string, q: string, requests: ArmRow<S>['requests']) => row(arm, q, { requests });
    const ok = [mk('off', 'q1', [r1]), mk('off', 'q2', [r1]), mk('on', 'q1', [r1, named]), mk('on', 'q2', [r1]), mk('control', 'q1', [r1, extra]), mk('control', 'q2', [r1])];
    const run = (rows: ArmRow<S>[]) => { try { gateRows(p21, rows, zero); return 'NOT REFUSED'; } catch (e) { return (e as TableRefused).reasons.join(' | '); } };
    expect(run(ok)).toBe('NOT REFUSED'); // q2: the planner named nothing; counted beside the table, not refused
    expect(rowsWithoutChange(p21.arms[1]!, ok)).toBe(1);
    expect(run([mk('off', 'q1', [r1, named]), ...ok.slice(1)])).toMatch(/off q1: a named-study search was sent/);
    expect(run([...ok.slice(0, 4), mk('control', 'q1', [r1, named]), ok[5]!])).toMatch(/control q1: a named-study search was sent/);
    expect(run([...ok.slice(0, 2), mk('on', 'q1', [r1]), ...ok.slice(3)])).toMatch(/on: no named-study search sent on any question/);
    expect(run([...ok.slice(0, 4), mk('control', 'q1', [r1]), ok[5]!])).toMatch(/control: no search beyond the base plan sent on any question/);
  });

  it("scores an arm's own failure as 0, and replaces a harness fault by its rerun", () => {
    const t = gateRows(plan, [
      ...clean.slice(0, 3),
      row('on', 'q2', { harnessFault: true, outcome: 'provider_error', scores: null }),
      row('on', 'q2', { attempt: 2, outcome: 'timeout', scores: null }),
    ], zero);
    expect(t.get('on')!.get('q2')).toEqual({ found: 0, total: 2 });
  });
  it('refuses rows for a question or an arm the plan does not have', () => {
    expect(refusal([...clean, row('on', 'q9')])).toMatch(/not in the plan/);
    expect(refusal([...clean, row('loop', 'q1')])).toMatch(/arm not in the plan/);
  });
});

describe('derangement', () => {
  it('never pairs a question with itself, and repeats for the same seed', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const d = derangement(ids, 's');
    for (const [k, v] of d) expect(v).not.toBe(k);
    expect([...derangement(ids, 's')]).toEqual([...d]);
    expect(new Set(d.values()).size).toBe(ids.length);
  });
});
