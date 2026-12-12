// What the form says when the server refuses a question: the reason, and a wait in a unit a person would use.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aboutWait, submitQuestion } from './submit';

const refuse = (error: object, status = 429) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } })));
const ask = () => submitQuestion({ question: 'Does drug X help condition Y in adults?' } as never, 'key-1');

afterEach(() => { vi.unstubAllGlobals(); });

describe('refusal messages', () => {
  it('says when the daily budget resets, in hours, not "tomorrow (about 523 min)"', async () => {
    refuse({ code: 'daily_cap_reached', message: 'cap', retryAfterSeconds: 523 * 60 });
    expect(await ask()).toEqual({ ok: false, message: "Today's research budget is used up. It resets in about 9 hours." });
  });
  it('falls back to "tomorrow" only when the server gives no wait', async () => {
    refuse({ code: 'daily_cap_reached', message: 'cap' });
    expect(await ask()).toEqual({ ok: false, message: "Today's research budget is used up. Please try again tomorrow." });
  });
  it('asks for the code again when the server refuses a question for want of it', async () => {
    refuse({ code: 'access_required', message: 'Asking a question needs the access code that came with the link to this site.' }, 401);
    expect(await ask()).toEqual({ ok: false, message: 'Asking a question needs the access code that came with the link to this site.', needsCode: true });
  });
  it('keeps short waits in minutes', () => {
    expect(aboutWait(60)).toBe('1 min');
    expect(aboutWait(89 * 60)).toBe('89 min');
    expect(aboutWait(150 * 60)).toBe('3 hours');
  });
});
