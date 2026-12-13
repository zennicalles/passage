// What a bug's cause may carry into a log line or the stored task: never a key, never a provider's response body.
import { describe, expect, it } from 'vitest';
import { describeBug, redact } from './log.ts';

// Every key below is made up for this test.
const env = {
  VALYU_API_KEY: 'vy_FAKE_not_a_real_key_0001',
  ANTHROPIC_API_KEY: 'sk-ant-FAKE-not-a-real-key-0002',
  API_KEYS: JSON.stringify({ reviewer: 'rv-FAKE-client-key-01', web: 'wb-FAKE-client-key-02' }),
};
const secrets = [env.VALYU_API_KEY, env.ANTHROPIC_API_KEY, 'rv-FAKE-client-key-01', 'wb-FAKE-client-key-02'];

describe('redact', () => {
  it('cuts every secret in the environment, including each key inside API_KEYS', () => {
    const text = `failed with ${env.VALYU_API_KEY} and ${env.ANTHROPIC_API_KEY}; client keys rv-FAKE-client-key-01, wb-FAKE-client-key-02`;
    const out = redact(text, env);
    for (const s of secrets) expect(out).not.toContain(s);
    expect(out).toContain('failed with');
  });

  it('cuts key-shaped text, bearer tokens and a response body even when the value is not in the environment', () => {
    const out = redact(
      'Request failed: Authorization: Bearer abc.def.ghi x-api-key=unknown-key-123 sk-proj-AbCdEfGh12345678 ' +
        'token ZmFrZS1iYXNlNjQtc2VjcmV0LXRoYXQtaXMtbG9uZy1lbm91Z2g= 400 {"type":"error","error":{"message":"the user asked about warfarin"}}',
      {},
    );
    for (const s of ['abc.def.ghi', 'unknown-key-123', 'sk-proj-AbCdEfGh12345678', 'ZmFrZS1iYXNlNjQt', 'warfarin', '"type"']) expect(out).not.toContain(s);
    expect(out).toContain('Request failed');
    expect(out).toContain('[body removed]');
  });

  it('keeps an ordinary message as it is, and stops at 300 characters', () => {
    expect(redact("Cannot read properties of undefined (reading 'sources')", env)).toBe("Cannot read properties of undefined (reading 'sources')");
    expect(redact('x '.repeat(400), env).length).toBeLessThanOrEqual(301);
  });
});

describe('describeBug', () => {
  it("gives the name, the redacted message and the first frames, without this machine's path or a key", () => {
    let error: Error;
    try {
      (undefined as unknown as { sources: string }).sources.toString();
      throw new Error('unreachable');
    } catch (e) {
      error = e as Error;
    }
    error.message = `${error.message} while calling with ${env.ANTHROPIC_API_KEY}`;
    const bug = describeBug(error, env);
    expect(bug.name).toBe('TypeError');
    expect(bug.message).toMatch(/^Cannot read properties of undefined/);
    expect(bug.message).not.toContain(env.ANTHROPIC_API_KEY);
    expect(bug.stack).toContain('apps/api/src/log.test.ts');
    expect(bug.stack).not.toMatch(/[A-Za-z]:[\\/]|\/Users\/|\/home\//);
  });

  it('describes a thrown non-error by its type and redacted text', () => {
    expect(describeBug(`boom ${env.VALYU_API_KEY}`, env)).toEqual({ name: 'string', message: 'boom [secret]', stack: '' });
  });
});
