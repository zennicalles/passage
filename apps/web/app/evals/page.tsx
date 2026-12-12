// Built at deploy time from the evals package's site file; the page never calls the backend.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Metadata } from 'next';
import { EvalsSite } from 'evals/site';
import data from 'evals/site/evals.json';
import { EvalsReport } from '@/components/EvalsReport';
import type { RunFile } from '@/components/EvalsCompare';
import { PRODUCT_NAME } from '@/lib/product';

export const metadata: Metadata = { title: `How we know it works · ${PRODUCT_NAME}` };

// A file that does not match the agreed shape fails the build, rather than showing wrong numbers.
const site = EvalsSite.parse(data);

// The run's own list of its clipped files, copied into public/ by scripts/copy-eval-runs.ts before the build.
function runFiles(): RunFile[] | null {
  if (!site.runsUrl) return null;
  const index = join(process.cwd(), 'public', site.runsUrl, 'index.json');
  return existsSync(index) ? (JSON.parse(readFileSync(index, 'utf8')) as RunFile[]) : null;
}

export default function EvalsPage() {
  return <EvalsReport site={site} runFiles={runFiles()} />;
}
