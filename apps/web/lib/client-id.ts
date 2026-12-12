// A random id per browser, kept in an http-only cookie. It only scopes "your tasks";
// reading a task needs its id, not this cookie.
import 'server-only';
import { cookies } from 'next/headers';

const COOKIE = 'client_id';
const ONE_YEAR = 60 * 60 * 24 * 365;

export async function readClientId(): Promise<string | undefined> {
  const value = (await cookies()).get(COOKIE)?.value;
  return value && /^[a-f0-9-]{36}$/.test(value) ? value : undefined;
}

// Only callable from a route handler or server action: those are the places Next lets us set cookies.
export async function ensureClientId(): Promise<string> {
  const existing = await readClientId();
  if (existing) return existing;
  const id = crypto.randomUUID();
  (await cookies()).set(COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: ONE_YEAR });
  return id;
}
