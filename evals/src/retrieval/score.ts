// Recall of expected studies: which of a question's expected studies are among the results an arm retrieved.
// A study is found when any result IS that study (identity.ts), never when a result merely mentions it.
import type { Source } from '@research-service/shared';
import type { ExpectedStudy } from '../questions/schema.ts';
import { identityOf, isStudy, type Identity, type ResultLike } from './identity.ts';

export type StudyResult = { found: string[]; missed: string[] };

export function studiesFound(expected: Pick<ExpectedStudy, 'study' | 'ids'>[], results: ResultLike[]): StudyResult {
  const identities: Identity[] = results.map(identityOf);
  const found: string[] = [];
  const missed: string[] = [];
  for (const s of expected) (identities.some((id) => isStudy(id, s.ids)) ? found : missed).push(s.study);
  return { found, missed };
}

/** A merged Source carries several identities: its own fields, its card, and every URL it came back under. */
export function resultsOfSource(source: Source): ResultLike[] {
  const card = source.card as Record<string, unknown>;
  const patent = card.kind === 'patent'
    ? { patent_number: String(card.patentNumber).replace(/^US/i, ''), country: 'US' }
    : undefined;
  return [
    {
      url: source.url, doi: source.doi ?? (card.doi as string | undefined), id: source.valyuId,
      pmid: card.pmid as string | undefined, pmcid: card.pmcid as string | undefined, metadata: patent,
    },
    ...source.links.map((l) => ({ url: l.url })),
  ];
}

/** Recall for one question: found / reachable expected studies. Unreachable studies leave the denominator. */
export function recall(expected: ExpectedStudy[], results: ResultLike[], unreachable: Set<string> = new Set()) {
  const counted = expected.filter((s) => !unreachable.has(s.study));
  const { found, missed } = studiesFound(counted, results);
  return { found, missed, total: counted.length, recall: counted.length ? found.length / counted.length : NaN };
}
