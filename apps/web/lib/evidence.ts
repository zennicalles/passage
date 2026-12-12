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

/**
 * The tier code set, in words. Nothing finer than the code knows: "paper linked to NCT…", never
 * "the trial's own paper", because a linked paper is sometimes a commentary.
 */
export function tierLabel(source: Source, short = false): string {
  if (short && source.tier === 'trial_linked_paper') return 'Paper linked to a trial';
  if (short && source.tier === 'web') return 'Web page';
  switch (source.tier) {
    case 'registry_record': return 'Registry record';
    case 'trial_linked_paper': return source.trialNctId ? `Paper linked to ${source.trialNctId}` : 'Paper linked to a trial';
    case 'journal_paper': return 'Journal paper';
    case 'preprint': return 'Preprint';
    case 'drug_label': return 'Drug label';
    case 'patent': return 'Patent';
    case 'compound_record': return 'Compound record';
    case 'web': return source.trialNctId ? `Web page, reports ${source.trialNctId}` : 'Web page';
    default: return KIND_LABEL[source.card.kind];
  }
}

/** Links built from identifiers the source gave us. Never guessed: no identifier, no link. */
export function identifierLinks(card: SourceCard): { label: string; url: string }[] {
  const links: { label: string; url: string }[] = [];
  if (card.kind === 'paper' || card.kind === 'preprint') {
    // Valyu often gives the DOI only at the end of its citation string; it is still the source's own identifier.
    const doi = card.doi ?? card.citation?.match(/https?:\/\/doi\.org\/(10\.\S+?)[.,;]?$/)?.[1];
    if (doi) links.push({ label: `DOI ${doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}`, url: doi.startsWith('http') ? doi : `https://doi.org/${doi}` });
    if (card.pmid) links.push({ label: `PubMed ${card.pmid}`, url: `https://pubmed.ncbi.nlm.nih.gov/${card.pmid}/` });
    if (card.pmcid) links.push({ label: card.pmcid, url: `https://pmc.ncbi.nlm.nih.gov/articles/${card.pmcid}/` });
  }
  if (card.kind === 'trial' && /^NCT\d{8}$/.test(card.nctId)) {
    links.push({ label: `ClinicalTrials.gov ${card.nctId}`, url: `https://clinicaltrials.gov/study/${card.nctId}` });
  }
  return links;
}

/** "PHASE3" → "Phase 3", "PHASE2, PHASE3" → "Phase 2, Phase 3", "NA" → "Not applicable". */
/**
 * Valyu sometimes sends the literal text "N/A" (or "None", "null") for a missing field. Shown as is, a results date of
 * "N/A" reads as "results posted". This drops such values from a card's top-level text fields, so every view treats
 * them as missing. "NA" alone is kept: it is the registry's own phase value, "not applicable".
 */
const PLACEHOLDER = /^\s*(N\/A|n\/a|None|null|undefined|-)?\s*$/;
export function withoutPlaceholders(card: SourceCard): SourceCard {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(card)) if (!(typeof v === 'string' && PLACEHOLDER.test(v))) out[k] = v;
  return out as SourceCard;
}

/** The source with placeholder card values removed (see withoutPlaceholders). */
export function cleanSource(source: Source): Source {
  return { ...source, card: withoutPlaceholders(source.card) };
}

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

/** Author names as people: email addresses (some records list a contact address as an author) are left out. */
export function realAuthors(authors?: string[]): string[] {
  return (authors ?? []).map((a) => a.trim()).filter((a) => a && !/@/.test(a));
}

/**
 * Passage text for display: page furniture Valyu's web crawl keeps in Markdown (images, link targets) is reduced to
 * its words, so "![](https://…png) Credit: [Rokas Tenys](https://…)" reads "Credit: Rokas Tenys". The words are
 * unchanged; the stored passage, which the checks and the judge read, is not touched.
 */
export function passageForReading(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\((https?:[^)\s]*)\)/g, (_m, words: string, url: string) => words.trim() || url)
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function shortAuthors(given?: string[]): string | undefined {
  const authors = realAuthors(given);
  if (authors.length === 0) return undefined;
  return authors.length <= 3 ? authors.join(', ') : `${authors.slice(0, 3).join(', ')} et al.`;
}

export function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}
