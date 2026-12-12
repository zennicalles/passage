// The locked screen: the product's name, one honest line, the code field. A plain form, so it works without scripts.
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ACCESS_COOKIE, cookieValue, hasAccess, safeNext } from '@/lib/access';
import { PRODUCT_NAME } from '@/lib/product';

export const metadata: Metadata = { title: `Private preview · ${PRODUCT_NAME}`, robots: { index: false } };
export const dynamic = 'force-dynamic';

const ERRORS: Record<string, string> = {
  wrong: 'That code is not right.',
  wait: 'Too many wrong codes. Wait ten minutes and try again.',
};

export default async function AccessPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next: rawNext, error } = await searchParams;
  const next = safeNext(rawNext);
  if (hasAccess((await cookies()).get(ACCESS_COOKIE)?.value, 'read')) redirect(next);
  const configured = cookieValue() !== null;
  const message = error ? ERRORS[error] : undefined;
  return (
    <div className="mx-auto max-w-sm space-y-6 py-16">
      <div className="space-y-2">
        <h1 className="font-serif text-3xl">{PRODUCT_NAME}</h1>
        <p className="text-muted">This is a private preview. Enter the access code to continue.</p>
      </div>
      {configured ? (
        <form method="post" action="/api/access" className="space-y-3">
          <input type="hidden" name="next" value={next} />
          <label className="block space-y-1">
            <span className="text-sm font-medium">Access code</span>
            <input
              name="code" type="password" required minLength={8} maxLength={128} autoComplete="off" autoFocus spellCheck={false}
              aria-invalid={message ? true : undefined} aria-describedby={message ? 'access-error' : undefined}
              className="w-full rounded border border-rule bg-paper px-3 py-2 font-mono focus:border-accent focus:outline-none"
            />
          </label>
          {message && <p id="access-error" role="alert" className="text-sm text-fail">{message}</p>}
          <button type="submit" className="rounded bg-ink px-4 py-2 text-sm font-medium text-paper hover:bg-accent">Continue</button>
        </form>
      ) : (
        <p role="alert" className="text-sm text-fail">The site is not configured to accept a code yet, so it stays locked.</p>
      )}
    </div>
  );
}
