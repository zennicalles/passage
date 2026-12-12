// Number formats shared by the /evals sections. Rates are fractions 0..1; differences are in percentage points.
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const pts = (x: number) => {
  const n = Math.abs(Math.round(x * 100));
  return `${x > 0 ? '+' : x < 0 ? '−' : '±'}${n} pt${n === 1 ? '' : 's'}`;
};
/** Two significant figures under 10 cents ($0.058), three under a dollar ($0.156), cents above ($6.39). */
export const usd = (x: number) => `$${x >= 1 ? x.toFixed(2) : String(Number(x.toPrecision(x < 0.1 ? 2 : 3)))}`;
export const pctRange = (r: [number, number]) => `${Math.round(r[0] * 100)}–${Math.round(r[1] * 100)}%`;
export const ptsRange = (r: [number, number]) => `${pts(r[0])} to ${pts(r[1])}`;

/** What each scored metric is called on the page. An unknown name is shown as written, underscores spaced. */
export const METRIC_LABEL: Record<string, string> = {
  studiesFound: 'Expected studies found',
  supportedShare: 'Sentences the passage supports',
  rubric: 'Rubric criteria met',
  newestEvidence: 'Newest key study cited',
  meanCostUsd: 'Cost per question',
  meanSecs: 'Time per question',
};
export const metricLabel = (m: string) => METRIC_LABEL[m] ?? m.replaceAll('_', ' ');

/** A calendar date as people write it, "12 Dec 2026", read as the date itself whatever the reader's time zone. */
export function dayDate(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
