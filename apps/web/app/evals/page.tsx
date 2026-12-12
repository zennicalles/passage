// Built at deploy time from the evals package's site file; the page never calls the backend.
import type { Metadata } from 'next';
import { EvalsSite } from 'evals/site';
import data from 'evals/site/evals.json';
import { EvalsReport } from '@/components/EvalsReport';
import { PRODUCT_NAME } from '@/lib/product';

export const metadata: Metadata = { title: `How we know it works · ${PRODUCT_NAME}` };

// A file that does not match the agreed shape fails the build, rather than showing wrong numbers.
const site = EvalsSite.parse(data);

export default function EvalsPage() {
  return <EvalsReport site={site} />;
}
