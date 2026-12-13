// Both services refuse to start on a model the price table does not know: every cap rests on those prices.
import { describe, expect, it } from 'vitest';
import { followUpArmFromEnv, modelIdFromEnv } from './config.ts';

describe('modelIdFromEnv', () => {
  it('runs Haiku 5.5 when MODEL_ID is unset or empty, and a model the table knows when it is set', () => {
    expect(modelIdFromEnv({})).toBe('claude-haiku-5-5');
    expect(modelIdFromEnv({ MODEL_ID: '' })).toBe('claude-haiku-5-5');
    expect(modelIdFromEnv({ MODEL_ID: 'claude-haiku-5-5' })).toBe('claude-haiku-5-5');
  });

  it('refuses a model with no prices or token bound', () => {
    expect(() => modelIdFromEnv({ MODEL_ID: 'claude-sonnet-5-5' })).toThrow(/No prices or token bound for model "claude-sonnet-5-5"/);
  });
});

describe('followUpArmFromEnv', () => {
  it('is on unless set to off', () => {
    expect(followUpArmFromEnv({})).toBe('on');
    expect(followUpArmFromEnv({ FOLLOW_UP_ARM: '' })).toBe('on');
    expect(followUpArmFromEnv({ FOLLOW_UP_ARM: 'on' })).toBe('on');
    expect(followUpArmFromEnv({ FOLLOW_UP_ARM: 'off' })).toBe('off');
  });

  it('refuses any other value, the experiment arm control included, so the worker does not start', () => {
    for (const value of ['control', 'ON', 'true']) expect(() => followUpArmFromEnv({ FOLLOW_UP_ARM: value })).toThrow('FOLLOW_UP_ARM must be on or off');
  });
});
