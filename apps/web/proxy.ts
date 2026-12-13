// Runs before every page and API request. In 'all' mode a visitor without the access cookie is sent to the
// locked screen, and API calls get 401, so the gate cannot be walked around by calling /api/tasks directly.
// The API route handlers check again themselves; this is the first line, not the only one.
import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, accessRequired, hasAccess } from '@/lib/access';

const OPEN = new Set(['/access', '/api/access']);

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (OPEN.has(pathname)) return NextResponse.next();
  const cookie = request.cookies.get(ACCESS_COOKIE)?.value;
  const startsTask = pathname === '/api/tasks' && request.method === 'POST';
  if (hasAccess(cookie, startsTask ? 'submit' : 'read')) return NextResponse.next();
  if (pathname.startsWith('/api/')) return accessRequired(startsTask ? 'submit' : 'read');
  const to = new URL('/access', request.url);
  to.searchParams.set('next', pathname + search);
  return NextResponse.redirect(to, 307);
}

export const config = {
  // Everything except Next's static files, the image optimiser, the site icon and the files browsers and crawlers ask for.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt).*)'],
};
