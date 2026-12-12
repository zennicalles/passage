// The access gate, tested through the real proxy and route handlers with the settings in the environment.
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { POST as unlock } from '../app/api/access/route';
import { GET as getTasks, POST as postTask } from '../app/api/tasks/route';
import { GET as getTask } from '../app/api/tasks/[id]/route';
import { proxy } from '../proxy';
import { ACCESS_COOKIE, resetWrongAttempts } from '../lib/access';

const CODE = 'test-code-0123456789abcdefghij';
const BASE = 'https://passage.example';
const saved = { gate: process.env.SITE_GATE, code: process.env.SITE_ACCESS_CODE };

function setGate(mode: string | undefined, code: string | undefined = CODE) {
  if (mode === undefined) delete process.env.SITE_GATE; else process.env.SITE_GATE = mode;
  if (code === undefined) delete process.env.SITE_ACCESS_CODE; else process.env.SITE_ACCESS_CODE = code;
}

const req = (path: string, init: { method?: string; cookie?: string; ip?: string } = {}) =>
  new NextRequest(`${BASE}${path}`, {
    method: init.method ?? 'GET',
    headers: { ...(init.cookie ? { cookie: init.cookie } : {}), 'x-forwarded-for': init.ip ?? '203.0.113.1' },
  });

async function unlockWith(code: string, ip = '203.0.113.1') {
  return unlock(new Request(`${BASE}/api/access`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ code }),
  }));
}

async function goodCookie(): Promise<string> {
  const res = await unlockWith(CODE);
  expect(res.status).toBe(204);
  const set = res.headers.get('set-cookie')!;
  return set.split(';')[0];
}

beforeEach(() => resetWrongAttempts());
afterEach(() => setGate(saved.gate, saved.code));

describe('mode all', () => {
  beforeEach(() => setGate('all'));

  it('sends a page visitor without the cookie to the locked screen, keeping where they were going', () => {
    const res = proxy(req('/t/abc?x=1'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(`${BASE}/access?next=%2Ft%2Fabc%3Fx%3D1`);
  });

  it('refuses direct API calls without the cookie, in the proxy and in the route handlers themselves', async () => {
    for (const [path, method] of [['/api/tasks', 'POST'], ['/api/tasks', 'GET'], ['/api/tasks/abc', 'GET']] as const) {
      const res = proxy(req(path, { method }));
      expect(res.status, `${method} ${path}`).toBe(401);
      const { error } = await res.json();
      expect(error.code).toBe('access_required');
      // A locked site says so; asking a question says that is what needs the code.
      expect(error.message).toBe(method === 'POST' ? 'Asking a question needs the access code that came with the link to this site.' : 'This site is a private preview. Enter the access code first.');
    }
    expect((await postTask(req('/api/tasks', { method: 'POST' }))).status).toBe(401);
    expect((await getTasks(req('/api/tasks'))).status).toBe(401);
    expect((await getTask(req('/api/tasks/abc'), { params: Promise.resolve({ id: 'abc' }) })).status).toBe(401);
  });

  it('leaves the locked screen and the unlock route open', () => {
    expect(proxy(req('/access')).headers.get('x-middleware-next')).toBe('1');
    expect(proxy(req('/api/access', { method: 'POST' })).headers.get('x-middleware-next')).toBe('1');
  });

  it('a right code sets an httpOnly, Secure, SameSite=Lax cookie that then lets requests through', async () => {
    const res = await unlockWith(CODE);
    const set = res.headers.get('set-cookie')!;
    expect(set).toMatch(new RegExp(`^${ACCESS_COOKIE}=`));
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Secure/i);
    expect(set).toMatch(/SameSite=lax/i);
    expect(set).toMatch(/Path=\//);
    expect(set).toMatch(/Max-Age=2592000/);
    expect(set).not.toContain(CODE); // the cookie holds a signature, never the code
    const cookie = set.split(';')[0];
    expect(proxy(req('/t/abc', { cookie })).headers.get('x-middleware-next')).toBe('1');
    expect(proxy(req('/api/tasks', { method: 'POST', cookie })).headers.get('x-middleware-next')).toBe('1');
  });

  it('a wrong code gets 401 and no cookie; a forged cookie gets nothing', async () => {
    const res = await unlockWith('not-the-code-at-all');
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('access_denied');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(proxy(req('/', { cookie: `${ACCESS_COOKIE}=forged` })).status).toBe(307);
  });

  it('changing the code signs out everyone who used the old one', async () => {
    const cookie = await goodCookie();
    setGate('all', 'a-brand-new-code-9876543210');
    expect(proxy(req('/', { cookie })).status).toBe(307);
  });

  it('slows guessing: after five wrong codes from one address, even the right code waits', async () => {
    for (let i = 0; i < 5; i++) expect((await unlockWith(`wrong-guess-${i}`, '198.51.100.7')).status).toBe(401);
    const blocked = await unlockWith(CODE, '198.51.100.7');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await unlockWith(CODE, '198.51.100.8')).status).toBe(204); // another address is unaffected
  });

  it('a form post (no scripts) redirects back to the page, and never off the site', async () => {
    const form = (next: string, code: string) => unlock(new Request(`${BASE}/api/access`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, next }),
    }));
    const ok = await form('/t/abc', CODE);
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toBe(`${BASE}/t/abc`);
    expect((await form('//evil.example/x', CODE)).headers.get('location')).toBe(`${BASE}/`);
    expect((await form('/t/abc', 'nope-nope-nope')).headers.get('location')).toBe(`${BASE}/access?error=wrong&next=%2Ft%2Fabc`);
  });
});

describe('mode submit', () => {
  beforeEach(() => setGate('submit'));

  it('lets anyone read pages, examples and tasks, but starting a task needs the code', async () => {
    for (const path of ['/', '/t/sample-pcsk9', '/evals', '/api/tasks/abc']) {
      expect(proxy(req(path)).headers.get('x-middleware-next'), path).toBe('1');
    }
    const refused = proxy(req('/api/tasks', { method: 'POST' }));
    expect(refused.status).toBe(401);
    // The site is open to read, so the refusal never calls it private.
    expect((await refused.json()).error.message).toBe('Asking a question needs the access code that came with the link to this site.');
    const fromRoute = await postTask(req('/api/tasks', { method: 'POST' }));
    expect(fromRoute.status).toBe(401);
    expect((await fromRoute.json()).error.message).not.toContain('private');
    const cookie = await goodCookie();
    expect(proxy(req('/api/tasks', { method: 'POST', cookie })).headers.get('x-middleware-next')).toBe('1');
  });
});

describe('mode off, and failing closed', () => {
  it('off: everything is open', () => {
    setGate('off', undefined);
    expect(proxy(req('/api/tasks', { method: 'POST' })).headers.get('x-middleware-next')).toBe('1');
  });

  it('an unset or misspelt mode means all', () => {
    setGate(undefined);
    expect(proxy(req('/')).status).toBe(307);
    setGate('Off ');
    expect(proxy(req('/')).status).toBe(307);
  });

  it('with no code configured nothing unlocks, not even an empty code', async () => {
    setGate('all', '');
    expect((await unlockWith('')).status).toBe(401);
    expect((await unlockWith('anything-at-all')).status).toBe(401);
    expect(proxy(req('/')).status).toBe(307);
  });
});
