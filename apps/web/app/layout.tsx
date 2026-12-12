import type { Metadata } from 'next';
import { IBM_Plex_Mono, Instrument_Sans, Newsreader } from 'next/font/google';
import { Paper } from '@/components/Paper';
import { SiteHeader } from '@/components/SiteHeader';
import { PRODUCT_NAME, PRODUCT_TAGLINE } from '@/lib/product';
import './globals.css';

// Downloaded at build time and served from our own domain: the browser never calls Google.
const newsreader = Newsreader({ subsets: ['latin'], axes: ['opsz'], style: ['normal', 'italic'], variable: '--font-newsreader', display: 'swap' });
const instrument = Instrument_Sans({ subsets: ['latin'], variable: '--font-instrument', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono', display: 'swap' });

export const metadata: Metadata = { title: PRODUCT_NAME, description: PRODUCT_TAGLINE };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${newsreader.variable} ${instrument.variable} ${mono.variable}`}>
      <body className="min-h-screen">
        <Paper />
        <SiteHeader />
        <main className="page-in mx-auto max-w-7xl px-5 pb-16 pt-6 lg:px-8">{children}</main>
      </body>
    </html>
  );
}
