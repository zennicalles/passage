// The three statistical tools the evals use, and nothing else:
//   1. wilson(k, n): a 95% range for a rate (better than ±1.96·se when n is small or the rate is near 0 or 1).
//   2. pairedCompare(a, b): is arm B better than arm A on the same questions? A t-interval on the per-question
//      differences AND an exact sign-flip test; both must agree, otherwise the verdict is "cannot_tell".
//   3. mean.

const Z95 = 1.96;

export function wilson(k: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const denom = 1 + (Z95 * Z95) / n;
  const centre = (p + (Z95 * Z95) / (2 * n)) / denom;
  const half = (Z95 * Math.sqrt((p * (1 - p)) / n + (Z95 * Z95) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);

// Two-sided 97.5% quantiles of Student's t. Between table rows we use the next smaller df, which widens the range.
const T975: [number, number][] = [
  [1, 12.706], [2, 4.303], [3, 3.182], [4, 2.776], [5, 2.571], [6, 2.447], [7, 2.365], [8, 2.306], [9, 2.262], [10, 2.228],
  [11, 2.201], [12, 2.179], [13, 2.16], [14, 2.145], [15, 2.131], [16, 2.12], [17, 2.11], [18, 2.101], [19, 2.093], [20, 2.086],
  [21, 2.08], [22, 2.074], [23, 2.069], [24, 2.064], [25, 2.06], [26, 2.056], [27, 2.052], [28, 2.048], [29, 2.045], [30, 2.042],
  [40, 2.021], [60, 2.0], [120, 1.98],
];
export function t975(df: number): number {
  let t = T975[0]![1];
  for (const [d, v] of T975) if (d <= df) t = v;
  return df > 120 ? 1.96 : t;
}

// Exact two-sided sign-flip test on paired differences: under "no difference", each difference is as likely to be
// negative as positive. p = share of the 2^n sign patterns whose |mean| is at least the observed |mean|.
// Above 20 non-zero pairs we sample 100,000 patterns with a fixed seed, so the result is repeatable.
export function signFlipP(diffs: number[]): number {
  const d = diffs.filter((x) => x !== 0);
  const n = d.length;
  if (n === 0) return 1;
  const observed = Math.abs(d.reduce((s, x) => s + x, 0)) - 1e-12;
  if (n <= 20) {
    let extreme = 0;
    for (let mask = 0; mask < 1 << n; mask++) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += mask & (1 << i) ? -d[i]! : d[i]!;
      if (Math.abs(sum) >= observed) extreme++;
    }
    return extreme / (1 << n);
  }
  let seed = 0x2545f491;
  const random = () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0) >>> 0) / 2 ** 32;
  const draws = 100_000;
  let extreme = 0;
  for (let k = 0; k < draws; k++) {
    let sum = 0;
    for (const x of d) sum += random() < 0.5 ? -x : x;
    if (Math.abs(sum) >= observed) extreme++;
  }
  return (extreme + 1) / (draws + 1);
}

export type Verdict = 'b_higher' | 'a_higher' | 'cannot_tell';

/** a[i] and b[i] are the same question under arms A and B. */
export function pairedCompare(a: number[], b: number[]) {
  if (a.length !== b.length) throw new Error('paired arms need the same questions');
  const diffs = b.map((x, i) => x - a[i]!);
  const n = diffs.length;
  const diff = mean(diffs);
  const sd = n > 1 ? Math.sqrt(diffs.reduce((s, x) => s + (x - diff) ** 2, 0) / (n - 1)) : 0;
  const half = n > 1 ? t975(n - 1) * (sd / Math.sqrt(n)) : Infinity;
  const range: [number, number] = [diff - half, diff + half];
  const p = signFlipP(diffs);
  const verdict: Verdict = p < 0.05 && range[0] > 0 ? 'b_higher' : p < 0.05 && range[1] < 0 ? 'a_higher' : 'cannot_tell';
  return { diff, range, p, n, verdict };
}
