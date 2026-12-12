// Number formats shared by the /evals sections. Rates are fractions 0..1; differences are in percentage points.
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const pts = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(Math.round(x * 100))} pts`;
export const usd = (x: number) => `$${x < 0.1 ? x.toFixed(3) : x.toFixed(2)}`;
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
