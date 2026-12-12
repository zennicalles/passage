// POST: check the access code and set the cookie. Accepts a form post (works without scripts: redirects back)
// or JSON (answers 204 or an error). The code is read from the body only, never from the URL.
import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, ACCESS_MAX_AGE_S, clientIp, codeMatches, cookieValue, recordWrong, retryAfterS, safeNext } from '@/lib/access';

const NO_STORE = { 'cache-control': 'no-store' };

export async function POST(request: Request) {
  const isForm = (request.headers.get('content-type') ?? '').includes('application/x-www-form-urlencoded');
  let code: string;
  let next = '/';
  if (isForm) {
    const form = await request.formData().catch(() => undefined);
    code = String(form?.get('code') ?? '');
    next = safeNext(String(form?.get('next') ?? '/'));
  } else {
    const body = (await request.json().catch(() => undefined)) as { code?: unknown } | undefined;
    code = typeof body?.code === 'string' ? body.code : '';
  }
  const back = (error: string) =>
    NextResponse.redirect(new URL(`/access?error=${error}&next=${encodeURIComponent(next)}`, request.url), { status: 303, headers: NO_STORE });

  const ip = clientIp(request.headers);
  const wait = retryAfterS(ip);
  if (wait > 0) {
    if (isForm) return back('wait');
    return NextResponse.json(
      { error: { code: 'too_many_attempts', message: `Too many wrong codes. Try again in ${Math.ceil(wait / 60)} minutes.` } },
      { status: 429, headers: { ...NO_STORE, 'retry-after': String(wait) } },
    );
  }

  const value = cookieValue();
  if (!value || code.length > 256 || !codeMatches(code)) {
    recordWrong(ip);
    if (isForm) return back('wrong');
    return NextResponse.json({ error: { code: 'access_denied', message: 'That code is not right.' } }, { status: 401, headers: NO_STORE });
  }

  const res = isForm
    ? NextResponse.redirect(new URL(next, request.url), { status: 303, headers: NO_STORE })
    : new NextResponse(null, { status: 204, headers: NO_STORE });
  res.cookies.set(ACCESS_COOKIE, value, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: ACCESS_MAX_AGE_S });
  return res;
}
