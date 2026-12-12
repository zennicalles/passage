// The access gate: a shared code, checked on the server, remembered in an httpOnly cookie.
// mode 'all': every page and API route needs it. 'submit': reading is open, starting a task needs it. 'off': open.
// The cookie holds an HMAC keyed by the code, so changing the code signs everyone out.
import 'server-only';

import { createHmac, timingSafeEqual } from 'node:crypto';
import { gateSettings } from './backend';

export const ACCESS_COOKIE = 'passage_access';
export const ACCESS_MAX_AGE_S = 30 * 24 * 60 * 60;
const TOKEN_LABEL = 'passage-access-v1';

export type AccessNeed = 'read' | 'submit';

function token(code: string): Buffer {
  return createHmac('sha256', code).update(TOKEN_LABEL).digest();
}

/** Does this request need the code for this kind of use? */
export function needsCode(need: AccessNeed): boolean {
  const { mode } = gateSettings();
  return mode === 'all' || (mode === 'submit' && need === 'submit');
}

/** The cookie value a correct code earns. Null when no code is configured: then nothing unlocks. */
export function cookieValue(): string | null {
  const { code } = gateSettings();
  return code ? token(code).toString('base64url') : null;
}

export function hasAccess(cookie: string | undefined, need: AccessNeed): boolean {
  if (!needsCode(need)) return true;
  const expected = cookieValue();
  if (!expected || !cookie) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(cookie);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Compares in constant time whatever the length typed: both sides are hashed to 32 bytes first. */
export function codeMatches(given: string): boolean {
  const { code } = gateSettings();
  if (!code) return false;
  return timingSafeEqual(token(code), token(given.trim()));
}

// Wrong attempts per client address. Counted in this server instance's memory only: Vercel may run several,
// so this slows guessing down rather than capping it. The code's length is what makes guessing hopeless.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_WRONG = 5;
const wrong = new Map<string, { count: number; resetAt: number }>();

export function retryAfterS(ip: string, now = Date.now()): number {
  const entry = wrong.get(ip);
  if (!entry || entry.resetAt <= now || entry.count < MAX_WRONG) return 0;
  return Math.ceil((entry.resetAt - now) / 1000);
}

export function recordWrong(ip: string, now = Date.now()): void {
  const entry = wrong.get(ip);
  if (!entry || entry.resetAt <= now) wrong.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  else entry.count += 1;
  if (wrong.size > 10_000) for (const [k, v] of wrong) if (v.resetAt <= now) wrong.delete(k);
}

export function resetWrongAttempts(): void {
  wrong.clear();
}

/** The client's address as Vercel reports it; the first entry of x-forwarded-for. */
export function clientIp(headers: Headers): string {
  return (headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
}

/** Only same-site paths, so the unlock form cannot be used to send someone elsewhere. */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}

/** The 401 for a request without access, worded for what was refused: asking a question, or the site itself. */
export function accessRequired(need: AccessNeed = 'read'): Response {
  const message = need === 'submit'
    ? 'Asking a question needs the access code that came with the link to this site.'
    : 'This site is a private preview. Enter the access code first.';
  return Response.json(
    { error: { code: 'access_required', message } },
    { status: 401, headers: { 'cache-control': 'no-store' } },
  );
}

/** For route handlers: a 401 response when the request lacks access, else null. */
export function guard(request: Request, need: AccessNeed): Response | null {
  const cookie = request.headers.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${ACCESS_COOKIE}=`))?.slice(ACCESS_COOKIE.length + 1);
  return hasAccess(cookie, need) ? null : accessRequired(need);
}
