// Both services refuse to start on a model the price table does not know: every cap rests on those prices.
import { describe, expect, it } from 'vitest';
import { modelIdFromEnv } from './config.ts';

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
