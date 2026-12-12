import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, Source_Serif_4 } from 'next/font/google';
import Link from 'next/link';
import { LookPreview } from '@/components/LookPreview';
import { designPreviewEnabled } from '@/lib/backend';
import { PRODUCT_NAME, PRODUCT_TAGLINE } from '@/lib/product';
import './globals.css';

// Downloaded at build time and served from our own domain: the browser never calls Google.
const serif = Source_Serif_4({ subsets: ['latin'], variable: '--font-source-serif', display: 'swap' });
const sans = IBM_Plex_Sans({ subsets: ['latin'], variable: '--font-plex-sans', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono', display: 'swap' });

export const metadata: Metadata = { title: PRODUCT_NAME, description: PRODUCT_TAGLINE };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen">
        <header className="border-b border-rule bg-panel">
          <nav className="mx-auto flex max-w-7xl items-baseline gap-6 px-5 py-3 lg:px-8 text-sm">
            <Link href="/" className="text-[0.9375rem] font-semibold tracking-tight text-ink">{PRODUCT_NAME}</Link>
            <span className="hidden text-muted sm:inline">{PRODUCT_TAGLINE}</span>
            <Link href="/evals" className="ml-auto text-muted hover:text-ink">How we know it works</Link>
          </nav>
        </header>
        <main className="mx-auto max-w-7xl px-5 py-8 lg:px-8">{children}</main>
        {designPreviewEnabled() && <LookPreview />}
      </body>
    </html>
  );
}
