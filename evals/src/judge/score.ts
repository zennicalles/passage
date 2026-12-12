// Scores a judge against a planted set's key: how many planted faults it flags (by type) and how many clean
// sentences it wrongly flags. "Flags" means any label other than supported; the strict count (label "not" only)
// is reported beside it. Ranges are Wilson 95%.
import { wilson } from '../stats.ts';
import type { KeyEntry } from '../planted/build.ts';
import type { Verdict } from './judge.ts';

export type Rate = { k: number; n: number; rate: number; range: [number, number] };
const rate = (k: number, n: number): Rate => ({ k, n, rate: n ? k / n : 0, range: wilson(k, n) });

export type PlantedScore = {
  caught: Rate; caughtStrict: Rate; falseAlarms: Rate; falseAlarmsStrict: Rate;
  byType: Record<string, Rate>; unanswered: number; quotesNotFound: number;
};

export function scorePlanted(key: KeyEntry[], verdicts: Map<string, (Verdict & { quoteFound: boolean | null }) | null>): PlantedScore {
  const faulty = key.filter((k) => k.truth === 'not_supported');
  const clean = key.filter((k) => k.truth === 'supported');
  const flagged = (k: KeyEntry, strict: boolean) => {
    const v = verdicts.get(k.id);
    return !!v && (strict ? v.label === 'not' : v.label !== 'supported');
  };
  const count = (xs: KeyEntry[], strict: boolean) => xs.filter((k) => flagged(k, strict)).length;
  const byType: Record<string, Rate> = {};
  for (const t of [...new Set(faulty.map((k) => k.faultType!))].sort()) {
    const xs = faulty.filter((k) => k.faultType === t);
    byType[t] = rate(count(xs, false), xs.length);
  }
  return {
    caught: rate(count(faulty, false), faulty.length),
    caughtStrict: rate(count(faulty, true), faulty.length),
    falseAlarms: rate(count(clean, false), clean.length),
    falseAlarmsStrict: rate(count(clean, true), clean.length),
    byType,
    unanswered: key.filter((k) => !verdicts.get(k.id)).length,
    quotesNotFound: [...verdicts.values()].filter((v) => v?.quoteFound === false).length,
  };
}
