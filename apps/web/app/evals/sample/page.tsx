// Local design preview only: the /evals layout filled with evals/site/evals.sample.json, whose numbers are invented.
// Not found unless DESIGN_PREVIEW=1 against a local backend, so it can never be served from Vercel.
import { notFound } from 'next/navigation';
import { EvalsSite } from 'evals/site';
import sample from '../../../../../evals/site/evals.sample.json';
import { EvalsReport } from '@/components/EvalsReport';
import { designPreviewEnabled } from '@/lib/backend';

export const dynamic = 'force-dynamic';

export default function EvalsSamplePage() {
  if (!designPreviewEnabled()) notFound();
  const site = EvalsSite.parse(sample);
  return (
    <>
      <p role="note" className="mb-8 rounded border border-fail p-3 text-sm text-fail">
        <strong>Layout preview with invented numbers.</strong> Every figure on this page comes from the evals sample file and measures nothing.
      </p>
      <EvalsReport site={{ ...site, placeholder: false }} />
    </>
  );
}
