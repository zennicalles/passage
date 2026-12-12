import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pollRuleFrom } from './run/scaling-inputs.ts';
import { callsForTask, cell, scaling, type ScalingInputs } from './scaling.ts';

const rule = { below: [[20_000, 2_000], [180_000, 4_000]] as [number, number][], afterMs: 8_000 };

describe('scaling arithmetic', () => {
  it('reads the polling pace from the api as written', () => {
    const docs = readFileSync(fileURLToPath(new URL('../../apps/api/src/store/docs.ts', import.meta.url)), 'utf8');
    expect(pollRuleFrom(docs)).toEqual(rule);
  });

  it('counts a viewer\'s calls: the POST, polls at the pace for the task\'s age, and the final answer', () => {
    // polls at 2, 4, ... 20 s (10), then every 4 s: 24 s is final
    expect(callsForTask(23_000, rule)).toBe(1 + 10 + 1);
    expect(callsForTask(1_000, rule)).toBe(2);
    expect(callsForTask(184_000, rule)).toBe(1 + 10 + 40 + 1);
  });

  it('prints one significant figure below 1 and two above', () => {
    expect([0.42, 4.2, 42, 0.011, 1.1, 1200, 120_000].map(cell)).toEqual(['0.4', '4.2', '42', '0.01', '1.1', '1,200', '120,000']);
  });

  it('derives every cell from the inputs, with 10x and 100x as multiples', () => {
    const task = { questionId: 'q', status: 'completed', startedMs: 2_000, finishedMs: 74_000, searches: 12, modelCalls: 4, inputTokens: 48_000, outputTokens: 2_000, thinkingTokens: 7_600 };
    const inp: ScalingInputs = {
      run: 'r', commit: 'c', tasks: [task, task], pollRule: rule, budgetWritesPerTask: 2, pageCallsPerTask: 2,
      limits: { queueAtOnce: 4, taskCapUsd: 0.4, dailyCapUsd: 5, vercelCallsAMonth: 1e6, inputTokensAMinute: 2e6, outputTokensAMinute: 4e5 },
    };
    const s = scaling(inp);
    // 20 an hour for 72 s each = 0.4 at once; held 74 s = 0.41
    expect(s.rows.running).toEqual(['0.4', '4', '40']);
    expect(s.rows.searchesADay).toEqual(['1,200', '12,000', '120,000']);
    expect(s.rows.budgetWrites).toEqual(['0.01', '0.1', '1.1']);
    // 9,600 output tokens over 72 s = 8,000 a minute = 2% of 400k per running task; 0.4 running = 0.8%
    expect(s.measured.outPerRunningMin).toBeCloseTo(8_000);
    expect(s.rows.tokens).toEqual(['<1%', '~8%', '~80%']);
    expect(s.breaks.tokenLimitAtOnce).toBeCloseTo(50);
    expect(s.breaks.admittedLimit).toBe(12);
    expect(s.breaks.queueAt).toBeCloseTo(10);
    expect(s.breaks.vercelAtIfGateCounts).toBeCloseTo(s.breaks.vercelAt / 2);
  });
});
