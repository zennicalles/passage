// "Newest pivotal evidence used", checked by code: of a question's expected studies, the newest (by the year its
// registry gives for the study's paper) must be among the sources the report cites. Catches a report that rests on
// an older source whose claim later trials changed (tuning question Q2: a 2020 review cited for HFpEF, when
// EMPEROR-Preserved, 2021, and DELIVER, 2022, were expected). Needs at least two dated studies with different years;
// otherwise it is not measured, because "newest" means nothing.
import type { Source } from '@research-service/shared';
import type { ExpectedStudy } from '../questions/schema.ts';
import { resultsOfSource, studiesFound } from '../retrieval/score.ts';

export type IdCheck = { question: string; study: string; kind: string; title?: string };

/** The year of each expected study's paper, from the registry titles in id-checks ("… (Journal, 2023)"). */
export function studyYears(checks: IdCheck[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const c of checks) {
    const year = c.kind === 'doi' ? /, (\d{4})\)$/.exec(c.title ?? '')?.[1] : undefined;
    if (!year) continue;
    const q = out.get(c.question) ?? new Map<string, number>();
    q.set(c.study, Math.max(q.get(c.study) ?? 0, Number(year)));
    out.set(c.question, q);
  }
  return out;
}

export type Currency =
  | { status: 'not_measured'; reason: string }
  | { status: 'pass' | 'fail'; newestYear: number; newest: string[]; citedNewest: string[]; missedNewest: string[] };

export function newestEvidenceUsed(expected: ExpectedStudy[], years: Map<string, number> | undefined, cited: Source[]): Currency {
  const dated = expected.filter((e) => years?.has(e.study));
  const distinctYears = new Set(dated.map((e) => years!.get(e.study)));
  if (distinctYears.size < 2) return { status: 'not_measured', reason: 'fewer than two expected studies with different years' };
  const newestYear = Math.max(...[...distinctYears].map(Number));
  const newest = dated.filter((e) => years!.get(e.study) === newestYear);
  const { found, missed } = studiesFound(newest, cited.flatMap(resultsOfSource));
  return { status: missed.length ? 'fail' : 'pass', newestYear, newest: newest.map((e) => e.study), citedNewest: found, missedNewest: missed };
}
