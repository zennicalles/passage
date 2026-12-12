// Small pure helpers behind the evidence panel and the source cards.
import type { CardKind, Passage, Source, SourceCard } from './contract';

export interface PassageHit { passage: Passage; source: Source }

/** Passage id → the passage and the source it came from. */
export function indexPassages(sources: Source[]): Map<string, PassageHit> {
  const index = new Map<string, PassageHit>();
  for (const source of sources) for (const passage of source.passages) index.set(passage.id, { passage, source });
  return index;
}

/** The passages just before and after this one in the same source, for context. */
export function neighbours(hit: PassageHit): { before?: Passage; after?: Passage } {
  const ordered = [...hit.source.passages].sort((a, b) => a.order - b.order);
  const at = ordered.findIndex((p) => p.id === hit.passage.id);
  return { before: ordered[at - 1], after: ordered[at + 1] };
}

export const KIND_LABEL: Record<CardKind, string> = {
  paper: 'Paper',
  preprint: 'Preprint',
  trial: 'Clinical trial',
  patent: 'Patent',
  drug_label: 'Drug label',
  web: 'Web page',
  other: 'Database record',
};

/** Links built from identifiers the source gave us. Never guessed: no identifier, no link. */
export function identifierLinks(card: SourceCard): { label: string; url: string }[] {
  const links: { label: string; url: string }[] = [];
  if (card.kind === 'paper' || card.kind === 'preprint') {
    if (card.doi) links.push({ label: `DOI ${card.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}`, url: card.doi.startsWith('http') ? card.doi : `https://doi.org/${card.doi}` });
    if (card.pmid) links.push({ label: `PubMed ${card.pmid}`, url: `https://pubmed.ncbi.nlm.nih.gov/${card.pmid}/` });
    if (card.pmcid) links.push({ label: card.pmcid, url: `https://pmc.ncbi.nlm.nih.gov/articles/${card.pmcid}/` });
  }
  if (card.kind === 'trial' && /^NCT\d{8}$/.test(card.nctId)) {
    links.push({ label: `ClinicalTrials.gov ${card.nctId}`, url: `https://clinicaltrials.gov/study/${card.nctId}` });
  }
  return links;
}

/** "PHASE3" → "Phase 3", "PHASE2, PHASE3" → "Phase 2, Phase 3", "NA" → "Not applicable". */
export function formatPhase(phase: string): string {
  if (phase.trim().toUpperCase() === 'NA') return 'Not applicable';
  return phase.replace(/EARLY_PHASE(\d)/g, 'Early phase $1').replace(/PHASE(\d)/g, 'Phase $1');
}

/** "ACTIVE_NOT_RECRUITING" → "Active, not recruiting". */
export function formatRegistryValue(value: string): string {
  const words = value.toLowerCase().split('_');
  const text = words.join(' ').replace(/^active not/, 'active, not');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "B2" is a granted US patent, "A1" a published application. Only the common kind codes are named. */
export function patentKind(kindCode?: string): string | undefined {
  if (!kindCode) return undefined;
  if (/^B\d?$/.test(kindCode)) return `Granted (${kindCode})`;
  if (/^A\d?$/.test(kindCode)) return `Application (${kindCode})`;
  return kindCode;
}

export function shortAuthors(authors?: string[]): string | undefined {
  if (!authors || authors.length === 0) return undefined;
  return authors.length <= 3 ? authors.join(', ') : `${authors.slice(0, 3).join(', ')} et al.`;
}

export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}
