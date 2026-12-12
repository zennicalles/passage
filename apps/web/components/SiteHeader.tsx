'use client';

// The bar at the top. On the home page the name is the page's own large title, so the bar leaves it out.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PRODUCT_NAME } from '@/lib/product';

export function SiteHeader() {
  const home = usePathname() === '/';
  return (
    <header>
      <nav className="mx-auto flex max-w-7xl items-baseline gap-6 px-5 pb-2 pt-5 lg:px-8">
        {!home && <Link href="/" prefetch={false} className="wordmark" aria-label={PRODUCT_NAME}>{PRODUCT_NAME}<span aria-hidden className="wordmark-dot">.</span></Link>}
        <Link href="/evals" className="ml-auto font-serif text-base text-ink underline-offset-4 hover:underline">How we know it works</Link>
      </nav>
    </header>
  );
}
