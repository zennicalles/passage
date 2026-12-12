import { FAMILY_RANK, type Passage, type Source, type SourceTier } from '@research-service/shared';
import { keysFromUrl, parseResult, titleKey, cleanDoi, type ParsedRecord } from './parse.ts';
import { normalise, splitPassages } from './text.ts';
import type { SearchResults, ValyuResult } from './valyu-result.ts';

/** Passages kept per source. Bounds the writer's input (about 70 to 90 passages a task in the research round). */
export const MAX_PASSAGES_PER_SOURCE = 8;
/** Two passages whose first characters match after normalising are the same text from two copies. */
const SAME_PASSAGE_PREFIX = 200;

/**
 * A name the user wrote (a drug, gene or trial), with the planner's synonyms. A result that mentions none of
 * the entities is dropped. Class terms ("SGLT2 inhibitors") must never be passed here.
 */
export interface Entity {
  name: string;
  synonyms?: string[];
}

export interface Dropped {
  searchId: string;
  valyuId: string;
  source: string;
  title: string;
  reason: 'unknown_source' | 'no_named_entity' | 'not_the_named_study';
}

export interface SelectOptions {
  /** Sources from an earlier round. Their ids, passages and cards never change; new passages are appended. */
  prior?: Source[];
  entities?: Entity[];
  /** E14: searches made for a named study, by search id. A result of such a search that names the study is kept
   *  even if it names none of the entities (a registry record says "alirocumab", not "PCSK9"), provided some other
   *  kept result names an entity, so an invented drug still ends with nothing. */
  studyOf?: Record<string, { name: string; title?: string; only?: true }>;
  maxPassagesPerSource?: number;
}

export interface SelectOutput {
  /** Every source, prior ones first, in id order. */
  sources: Source[];
  /** Every passage of every source, in id order. */
  passages: Passage[];
  /** Ids of the sources this call created. */
  newSourceIds: string[];
  dropped: Dropped[];
  /** For each entity: whether any kept result mentions it. If none does, the report must say so. */
  entities: { name: string; mentioned: boolean }[];
}

const num = (id: string) => Number(id.slice(1));
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A title as plain words, so the same title compares equal however the provider marked it up: LaTeX ("Pb$_{10-x}$"),
 * a leading arXiv id ("[2302.01318] ..."), a footnote marker and its note, inline tags ("<i>x</i>", or the spaces parse.ts leaves where tags were) and Unicode minus or dashes. A chemical
 * formula split by that markup is joined back ("Pb10- x Cu x (PO4)6O" reads "Pb10-xCux(PO4)6O"); a run of tokens is
 * joined only if it holds a one-letter variable and a token with a digit, so ordinary words are never glued.
 */
export function plainTitle(t: string): string {
  const flat = t
    .replace(/^\s*\[\d{4}\.\d{4,5}(v\d+)?\]\s*/, '') // an arXiv abstract page's id before the title ("[2302.01318] ...")
    .replace(/\s*[\u2020\u2021].*$/s, '') // a footnote marker and what follows ("† Electronic supplementary information ...")
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\\[a-z]+/gi, '')
    .replace(/[$_^{}]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-');
  const tokens = flat.split(/\s+/).filter(Boolean);
  const variable = (w: string) => /^[a-z]$/.test(w);
  const piece = (w: string) => variable(w) || /^[A-Z][a-z]?$/.test(w) || (/\d/.test(w) && /^[([]?[A-Z(][\w()[\].+-]*$/.test(w));
  const out: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    let j = i;
    while (j < tokens.length && piece(tokens[j]!)) j++;
    const run = tokens.slice(i, j);
    if (run.length >= 2 && run.some(variable) && run.some((w) => /\d/.test(w))) {
      out.push(run.join(''));
      i = j;
    } else {
      out.push(tokens[i]!);
      i++;
    }
  }
  return out.join(' ');
}

const titleWords = (t: string) => new Set(plainTitle(t).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3));

/** A notice about a paper, not the paper: an erratum, correction, addendum, retraction or reply. */
const NOTICE = /\b(erratum|errata|corrigendum|correction|addendum|retraction|retracted|expression of concern|reply|response to|comment on)\b/i;

/** E15: a result's title is the expected one when it holds at least 70% of the expected title's longer words. */
export function sameTitle(actual: string, expected: string): boolean {
  const want = titleWords(expected);
  if (want.size < 3) return false;
  const have = titleWords(actual);
  return [...want].filter((w) => have.has(w)).length >= 0.7 * want.size;
}

/**
 * The evidence tier: what kind of evidence a source is, from its card and its stated trial only. Nothing finer: PubMed
 * indexes letters and editorials too, so no tier says "peer-reviewed", and a paper linked to a trial is not called
 * that trial's own paper.
 */
export function tierOf(s: Pick<Source, 'card' | 'trialNctId'>): SourceTier {
  switch (s.card.kind) {
    case 'trial':
      return 'registry_record';
    case 'paper':
      return s.trialNctId ? 'trial_linked_paper' : 'journal_paper';
    case 'preprint':
      return 'preprint';
    case 'drug_label':
      return 'drug_label';
    case 'patent':
      return 'patent';
    case 'web':
      return 'web';
    default:
      return 'compound_record';
  }
}

/**
 * The named-study match rule: the source is the named study itself, not a paper that cites it. Its title, its registry
 * acronym or its NCT id names the study as a whole word, or its title is the study's expected paper title.
 * Passage text never counts.
 */
export function isNamedStudy(s: Pick<Source, 'title' | 'card'>, name: string, title?: string): boolean {
  return titleNames(s.title, name) || isRecordOf(s.card, name) || Boolean(title && closeTitle(s.title, title));
}

/** The title names the study as a whole word ("DELIVER", not "DELIVERANCE"). */
export function titleNames(title: string, name: string): boolean {
  return mentions(title, name);
}

/** The card is the study's registry record: its NCT id is the name, or its acronym names it. */
export function isRecordOf(card: Source['card'], name: string): boolean {
  return card.kind === 'trial' && (card.nctId.toUpperCase() === name.trim().toUpperCase() || Boolean(card.acronym && mentions(card.acronym, name)));
}

/** Title words of a paper about a trial that is not its report: a secondary analysis, its design, a commentary. */
const NOT_THE_REPORT = /\b(analys[ie]s|rationale|design of|baseline characteristics|insights? from|lessons from|sub-?study)\b/i;

/**
 * The title is a trial's own report in one of the journals' forms, and none of the forms of a paper about it:
 * - "... (TRANSCEND-T2D-1): a double-blind, randomised, phase 3 trial" (the Lancet's, NEJM's and others');
 * - "...: The SPRINT Randomized Clinical Trial", directly after the colon (JAMA's);
 * - "NAME: a randomised trial of ...";
 * - "Results of the NAME trial" or "Final results of the NAME study", as the title's start.
 * "...: A Prespecified Analysis of the NAME Randomized Clinical Trial", "Rationale and design of ...", "Baseline
 * characteristics ...", "... insights from NAME", "Lessons from NAME" and "Topic: Results from the NAME trial" (a
 * secondary paper's form) are not.
 */
export function titledAsItsReport(title: string, name: string): boolean {
  if (NOT_THE_REPORT.test(title)) return false;
  const core = escape(name.trim().replace(/\s+(trial|study)$/i, ''));
  const forms = [
    `\\(${core}\\)\\s*:[^:]*\\b(trial|study)\\b`,
    `:\\s*(the\\s+)?${core}\\s+randomi[sz]ed(\\s+(clinical|controlled))?\\s+trial\\b`,
    `^${core}\\s*:\\s*an?\\s[^:]*\\brandomi[sz]ed\\b[^:]*\\b(trial|study)\\b`,
    `^(final\\s+)?results\\s+(of|from)\\s+the\\s+${core}(\\s+\\S+){0,3}?\\s+(trial|study)\\b`,
  ];
  return forms.some((f) => new RegExp(f, 'iu').test(title.trim()));
}

/** An arXiv id in a name ("arXiv 2307.12008", "2307.12008v2"), without its version. */
export function arxivIdIn(name: string): string | undefined {
  return /(?<![\d.])(\d{4}\.\d{4,5})(?:v\d+)?(?![\d.])/.exec(name)?.[1];
}

/** The result is the named study itself: its title is the study's expected title, or its link carries the name's arXiv id. */
export function isTheStudy(title: string, url: string, study: { name: string; title?: string }): boolean {
  const arxiv = arxivIdIn(study.name);
  return Boolean((study.title && closeTitle(title, study.title)) || (arxiv && new RegExp(`(?<![\\d.])${arxiv.replace('.', '\\.')}(?![\\d])`).test(url)));
}

/**
 * For the named-study list: the title is the study's own only if at least 90% of each title's longer words are in
 * the other. The looser `sameTitle` (70%, one way) took sibling trials' papers as the study's own: "Dapagliflozin in
 * Heart Failure with Mildly Reduced or Preserved Ejection Fraction" (DELIVER) for DAPA-HF, "Oral Semaglutide and
 * Cardiovascular Outcomes…" (PIONEER 6) for SUSTAIN-6. Every true match in the E15b runs scores 100% both ways.
 */
export function closeTitle(actual: string, expected: string): boolean {
  const a = titleWords(actual);
  const e = titleWords(expected);
  if (a.size < 3 || e.size < 3) return false;
  // "Erratum: <a ten-word title>" shares 10 of 11 words; a notice is never the paper itself.
  if (NOTICE.test(actual) !== NOTICE.test(expected)) return false;
  const shared = [...e].filter((w) => a.has(w)).length;
  return shared >= 0.9 * e.size && shared >= 0.9 * a.size;
}

function mentions(text: string, term: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(term.trim())}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

/** Keys of a stored source, rebuilt from its links, DOI and card, so a later round can merge into it. */
export function keysOfSource(s: Source): string[] {
  const keys: string[] = [];
  const c = s.card;
  if (c.kind === 'trial') keys.push(`nct:${c.nctId.toUpperCase()}`);
  if (c.kind === 'patent') {
    const n = c.patentNumber.replace(/\s+/g, '').toUpperCase();
    keys.push(`patent:${(/^[A-Z]{2}/.test(n) ? n : `${c.country ?? 'US'}${n}`).replace(/([A-Z]{2}\d+)[A-Z]\d?$/, '$1')}`);
  }
  if (c.kind === 'paper' || c.kind === 'preprint') {
    if (c.pmid) keys.push(`pmid:${c.pmid}`);
    if (c.pmcid) keys.push(`pmc:${c.pmcid.replace(/^PMC/i, '')}`);
  }
  const doi = cleanDoi(s.doi);
  if (doi) keys.push(`doi:${doi.toLowerCase()}`);
  for (const l of s.links) keys.push(...keysFromUrl(l.url));
  if (s.family === 'papers' || s.family === 'preprints' || s.family === 'web') {
    const t = titleKey(s.title);
    if (t) keys.push(t);
  }
  return [...new Set(keys)];
}

class UnionFind {
  private parent: number[] = [];
  add(): number {
    this.parent.push(this.parent.length);
    return this.parent.length - 1;
  }
  find(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]!]!;
    return i;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    // The lower index stays root, so a group's root is its first-seen member.
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

interface Item {
  searchId: string;
  rec: ParsedRecord;
  seq: number;
}

/**
 * Select: parse every result, drop unknown datasets and results that name none of the user's entities, merge
 * records of one study, and number sources S1… and passages P1… once. Deterministic: the same input in the same
 * order gives the same ids, so a replayed step never renumbers.
 */
export function selectSources(searches: SearchResults[], options: SelectOptions = {}): SelectOutput {
  const prior = options.prior ?? [];
  const maxPassages = options.maxPassagesPerSource ?? MAX_PASSAGES_PER_SOURCE;
  const entities = options.entities?.filter((e) => e.name.trim()) ?? [];
  const dropped: Dropped[] = [];
  const mentioned = new Set<string>();

  const items: Item[] = [];
  const named: Item[] = [];
  for (const s of searches) {
    for (const r of s.results) {
      const rec = parseResult(r);
      if (!rec) {
        dropped.push(drop(s.searchId, r, 'unknown_source'));
        continue;
      }
      const only = options.studyOf?.[s.searchId];
      if (only?.only) {
        // E20b: a search that may keep only the named study itself.
        if (isTheStudy(rec.title, String(r.url ?? ''), only)) {
          const it = { searchId: s.searchId, rec, seq: items.length };
          items.push(it);
          named.push(it);
        } else {
          dropped.push(drop(s.searchId, r, 'not_the_named_study'));
        }
        continue;
      }
      if (entities.length) {
        const haystack = `${rec.title}\n${rec.text}`;
        const hits = entities.filter((e) => [e.name, ...(e.synonyms ?? [])].some((t) => t.trim() && mentions(haystack, t)));
        if (!hits.length) {
          const study = options.studyOf?.[s.searchId];
          if (study && (mentions(haystack, study.name) || (study.title !== undefined && sameTitle(rec.title, study.title)))) {
            const it = { searchId: s.searchId, rec, seq: items.length };
            items.push(it);
            named.push(it);
          } else {
            dropped.push(drop(s.searchId, r, 'no_named_entity'));
          }
          continue;
        }
        hits.forEach((e) => mentioned.add(e.name));
      }
      items.push({ searchId: s.searchId, rec, seq: items.length });
    }
  }
  if (named.length && !mentioned.size) {
    // No result names any entity: the named-study results do not rescue the question (an invented drug).
    for (const it of named) {
      items.splice(items.indexOf(it), 1);
      dropped.push(drop(it.searchId, it.rec.raw, 'no_named_entity'));
    }
  }

  // Group: prior sources take nodes 0..p-1, so they are always the root of any group they are in.
  const uf = new UnionFind();
  const owner = new Map<string, number>();
  const link = (node: number, keys: string[]) => {
    for (const k of keys) {
      const o = owner.get(k);
      if (o === undefined) {
        owner.set(k, node);
        continue;
      }
      const ra = uf.find(node);
      const rb = uf.find(o);
      // Two prior sources are never merged: their ids and passages are fixed.
      if (ra !== rb && !(ra < prior.length && rb < prior.length)) uf.union(ra, rb);
    }
  };
  prior.forEach((s) => link(uf.add(), keysOfSource(s)));
  items.forEach((it) => link(uf.add(), it.rec.keys));

  const groups = new Map<number, Item[]>();
  items.forEach((it, i) => {
    const root = uf.find(prior.length + i);
    groups.set(root, [...(groups.get(root) ?? []), it]);
  });

  let nextS = Math.max(0, ...prior.map((s) => num(s.id))) + 1;
  let nextP = Math.max(0, ...prior.flatMap((s) => s.passages.map((p) => num(p.id)))) + 1;
  const sources = prior.map((s) => structuredClone(s));
  const newSourceIds: string[] = [];

  for (const [root, members] of [...groups].sort(([a], [b]) => a - b)) {
    const ranked = [...members].sort(
      (a, b) => FAMILY_RANK.indexOf(a.rec.family) - FAMILY_RANK.indexOf(b.rec.family) || a.seq - b.seq,
    );
    let src: Source;
    if (root < prior.length) {
      src = sources[root]!;
    } else {
      const top = ranked[0]!;
      src = newSource(`S${nextS++}`, top.rec);
      sources.push(src);
      newSourceIds.push(src.id);
    }
    const seen = new Set(src.passages.map((p) => normalise(p.text).slice(0, SAME_PASSAGE_PREFIX)));
    for (const it of ranked) {
      if (!src.links.some((l) => l.url === it.rec.url)) src.links.push({ url: it.rec.url, source: it.rec.dataset });
      if (!src.foundBy.includes(it.searchId)) src.foundBy.push(it.searchId);
      for (const text of splitPassages(it.rec.text)) {
        if (src.passages.length >= maxPassages) break;
        const sig = normalise(text).slice(0, SAME_PASSAGE_PREFIX);
        if (seen.has(sig)) continue;
        seen.add(sig);
        src.passages.push({ id: `P${nextP++}`, sourceId: src.id, order: src.passages.length, text });
      }
    }
  }

  return {
    sources,
    passages: sources.flatMap((s) => s.passages).sort((a, b) => num(a.id) - num(b.id)),
    newSourceIds,
    dropped,
    entities: entities.map((e) => ({ name: e.name, mentioned: mentioned.has(e.name) })),
  };
}

function newSource(id: string, rec: ParsedRecord): Source {
  const r = rec.raw;
  const s: Source = {
    id,
    url: rec.url,
    title: rec.title,
    links: [],
    source: rec.dataset,
    family: rec.family,
    valyuId: rec.valyuId,
    metadata: typeof r.metadata === 'object' && r.metadata !== null && !Array.isArray(r.metadata) ? { ...r.metadata } : {},
    card: rec.card,
    passages: [],
    foundBy: [],
  };
  const opt = {
    sourceType: typeof r.source_type === 'string' && r.source_type ? r.source_type : undefined,
    publicationDate: typeof r.publication_date === 'string' && r.publication_date ? r.publication_date : undefined,
    authors: Array.isArray(r.authors) && r.authors.length ? r.authors.filter((a): a is string => typeof a === 'string') : undefined,
    doi: cleanDoi(r.doi),
    citation: typeof r.citation === 'string' && r.citation ? r.citation : undefined,
    citationCount: Number.isInteger(r.citation_count) && r.citation_count! >= 0 ? r.citation_count : undefined,
    abstract: typeof r.abstract === 'string' && r.abstract ? r.abstract : undefined,
    relevanceScore: typeof r.relevance_score === 'number' ? r.relevance_score : undefined,
  };
  for (const [k, v] of Object.entries(opt)) if (v !== undefined) (s as unknown as Record<string, unknown>)[k] = v;
  const nct = statedTrial(rec);
  if (nct) s.trialNctId = nct;
  s.tier = tierOf(s);
  return s;
}

/**
 * The one trial registration a paper, preprint or web page states in its own text. Two or more different NCT numbers
 * (a review, a pooled analysis) link to none: the link must not suggest the source is one trial's report.
 */
export function statedTrial(rec: Pick<ParsedRecord, 'card' | 'text' | 'raw'>): string | undefined {
  if (!['paper', 'preprint', 'web'].includes(rec.card.kind)) return undefined;
  const abstract = typeof rec.raw.abstract === 'string' ? rec.raw.abstract : '';
  const found = new Set([...`${rec.text}\n${abstract}`.matchAll(/\bNCT\s?(\d{8})\b/g)].map((m) => `NCT${m[1]}`));
  return found.size === 1 ? [...found][0] : undefined;
}

function drop(searchId: string, r: ValyuResult, reason: Dropped['reason']): Dropped {
  return {
    searchId,
    valyuId: typeof r.id === 'string' ? r.id : '',
    source: typeof r.source === 'string' ? r.source : '',
    title: typeof r.title === 'string' ? r.title : '',
    reason,
  };
}
