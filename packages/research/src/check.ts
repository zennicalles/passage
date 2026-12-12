import type { Passage, Report, Source, TrialFlag, WrittenSentence } from '@research-service/shared';

/** A citation group as the writer may put it in the text: `[P12]` or `[P52, P63]`. */
export const CITATION_GROUP = /\s*\[(P\d+(?:\s*,\s*P\d+)*)\]/g;

/**
 * Numbers as written: 18.2, 0.72, 17,604, 2023. Not a digit that is part of a word (SGLT2, PCSK9, HbA1c) or the
 * tail of a decimal. A number after a hyphen ("GLP-1") is taken; the passage that names GLP-1 has it too.
 */
const NUMBER = /(?<![\p{L}\p{N}.,])\d+(?:[.,]\d+)*/gu;

export interface SentenceIssue {
  sentenceIndex: number;
  kind: 'no_citation' | 'unknown_passage';
  /** The unknown passage id, for unknown_passage. */
  passageId?: string;
}

export type NumberNotFound = Report['numbersNotFound'][number];

export interface CheckResult {
  /** True when every sentence cites at least one passage and every cited passage exists. */
  ok: boolean;
  issues: SentenceIssue[];
  /** Numbers in a sentence that none of its cited passages contains. A warning: shown, not fatal. */
  numbersNotFound: NumberNotFound[];
  /** cited: citations made (sentence × passage); resolved: those naming a passage we hold. */
  citationCheck: { cited: number; resolved: number };
  /** Sentences that set one party against another ("one trial ..., another ...") while citing a single source. */
  oneSourceConflicts: { sentenceIndex: number; sourceId: string }[];
}

// The same rule as the evals' check (evals/src/checks/disagreement.ts), so the two agree: a conflict word and two
// parties. A single source that itself reports a conflict ("trials have disagreed") is not caught.
const CONFLICT = /\b(conflict(s|ing|ed)?|disagree(s|d|ment)?|contradict(s|ed|ory|ion)?|inconsistent|at odds|diverge[sd]?|in contrast)\b/i;
const TWO_PARTIES = /\b(another|the other|a second|other (studies|trials|reviews|analyses|meta-analyses)|two (studies|trials|reviews|analyses|meta-analyses|sources|papers))\b/i;

export function claimsTwoPartyConflict(text: string): boolean {
  return CONFLICT.test(text) && TWO_PARTIES.test(text);
}

/** Sentence text without citation brackets. */
export function stripCitations(text: string): string {
  return text.replace(CITATION_GROUP, '').trim();
}

/** The passages a sentence cites: its passageIds plus any written in brackets in its text, in order, once each. */
export function citedIds(s: WrittenSentence): string[] {
  const fromText = [...s.text.matchAll(CITATION_GROUP)].flatMap((m) => m[1]!.split(/\s*,\s*/));
  return [...new Set([...s.passageIds.map((id) => id.trim()), ...fromText])];
}

/**
 * '17,604' → '17604'; '0.72' stays. A comma before a group of three digits is a thousands separator, also after a
 * longer first group ('5575,550', as one abstract prints 5,575,550).
 */
function normaliseNumber(n: string): string {
  return /^\d+(,\d{3})+(\.\d+)?$/.test(n) ? n.replace(/,/g, '') : n.replace(/,/g, '.');
}

/** Thousands grouped with a space, as many journals print them: '17 604', '35 135' (also thin and no-break spaces). */
const SPACED_THOUSANDS = /(?<![\p{L}\p{N}.,])\d{1,3}(?:[ \u00a0\u2009\u202f]\d{3})+(?![\p{N}]|[.,]\d)/gu;

/**
 * A label, not a value: 'type 2 diabetes', 'phase 3', 'stage 4', 'grade 3', 'class 2', and the 95 of '95% CI' (a
 * convention: passages often print the interval without it).
 */
const LABEL_NUMBER = /\b(?:type|phase|stage|grade|class)\s+(\d+)\b|\b95(?=\s?%\s?(?:CI\b|confidence\s+intervals?\b|credible\s+intervals?\b))/giu;

/** The null value of a ratio, not a result: 'the interval includes 1', 'excludes 1', 'crosses 1', 'spans 1.0'. */
const NULL_ONE = /\b(?:includ(?:es|ed|ing)|exclud(?:es|ed|ing)|cross(?:es|ed|ing)?|spann?(?:s|ed|ing)?|overlap(?:s|ped|ping)?)\s+(?:the\s+null(?:\s+value)?(?:\s+of)?\s+)?1(?:\.0+)?(?![\p{N}]|[.,]\d)/giu;

/** A decimal point printed as a middle dot, as The Lancet does ('11·5'): read as '11.5'. */
const MIDDLE_DOT = /(\d)[\u00b7\u2219\u22c5](?=\d)/gu;
const decimalDots = (text: string) => text.replace(MIDDLE_DOT, '$1.');

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const NUMBER_WORD = new RegExp(
  `\\b(?:(${TENS.slice(2).join('|')})(?:[-\\s](${UNITS.slice(1, 10).join('|')}))?|(${UNITS.join('|')}))\\b`,
  'giu',
);

/** Numbers written as words, 0 to 99: 'Twenty-eight' → '28'. Passages write them so at the start of a sentence. */
function wordNumbers(text: string): string[] {
  return [...text.matchAll(NUMBER_WORD)].map((m) =>
    m[3] ? String(UNITS.indexOf(m[3].toLowerCase())) : String(TENS.indexOf(m[1]!.toLowerCase()) * 10 + (m[2] ? UNITS.indexOf(m[2].toLowerCase()) : 0)),
  );
}

/** The numbers a sentence states, as compared: digits only, space-grouped thousands joined, labels left out. */
export function numbersIn(text: string): string[] {
  const joined = decimalDots(text).replace(SPACED_THOUSANDS, (m) => m.replace(/[ \u00a0\u2009\u202f]/g, ''));
  const labels = joined.replace(LABEL_NUMBER, (m) => m.replace(/\d+/, '')).replace(NULL_ONE, (m) => m.replace(/1(?:\.0+)?$/, ''));
  return [...labels.matchAll(NUMBER)].map((m) => normaliseNumber(m[0]));
}

/** Everything a passage can vouch for: its digits (split and joined), the numbers it writes as words. */
function passageNumbers(raw: string): Set<string> {
  const text = decimalDots(raw);
  const joined = text.replace(SPACED_THOUSANDS, (m) => m.replace(/[ \u00a0\u2009\u202f]/g, ''));
  return new Set([
    ...[...text.matchAll(NUMBER)].map((m) => normaliseNumber(m[0])),
    ...[...joined.matchAll(NUMBER)].map((m) => normaliseNumber(m[0])),
    ...wordNumbers(text),
  ]);
}

/** Lower case, with spaces and hyphens taken out: 'AlphaFold 3' and 'AlphaFold-3' both read 'alphafold3'. */
const squash = (text: string) => text.toLowerCase().replace(/[\s\u00a0\u2010-\u2013-]+/g, '');

/**
 * Numbers that are part of a name: the sentence says 'AlphaFold 3' or 'TRIUMPH-2', and a cited passage, a cited
 * source's title or the question writes the same name ('AlphaFold3', 'TRIUMPH-2'). Only the number right after a
 * capitalised word counts, and no digit may follow it there ('Trial 12' is not vouched for by 'Trial123').
 */
function nameNumbers(text: string, vouchers: string[]): Set<string> {
  const names = new Set<string>();
  for (const m of text.matchAll(/(\p{L}[\p{L}\p{N}]*)[\s\u00a0-](\d+)(?![\p{N}]|[.,]\d)/gu)) {
    // A name has a capital letter ('AlphaFold 3', 'CheckMate 143'); 'enrolled 120' is not one.
    if (!/\p{Lu}/u.test(m[1]!)) continue;
    const joined = new RegExp(`${squash(m[1]! + m[2]!).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`);
    if (vouchers.some((v) => joined.test(squash(v)))) names.add(m[2]!);
  }
  return names;
}

/** Web pages on PubMed carry the record's own date (81 of 81 matched the years of neighbouring PubMed ids in E10). */
const DATED_WEB = /(^|\.)pubmed\.ncbi\.nlm\.nih\.gov$/i;

/** A source's date where it can be trusted: not a web page's (often the crawl date), except on PubMed. */
export function reliableDate(s: Source): string | undefined {
  if (s.card.kind === 'web') return DATED_WEB.test(s.card.domain) ? (s.card.pageDate ?? s.publicationDate) : undefined;
  return s.publicationDate;
}

/**
 * Each source's year, as the writer is shown it (not for most web pages, whose dates are unreliable), so "a 2024
 * meta-analysis" is checked against the cited source's own date.
 */
export function sourceYears(sources: Source[]): Map<string, string> {
  const years = new Map<string, string>();
  for (const s of sources) {
    const y = /^(\d{4})/.exec(reliableDate(s) ?? '')?.[1];
    if (y) years.set(s.id, y);
  }
  return years;
}

/**
 * The code checks on the writer's sentences (no model): every sentence is cited, every cited id exists, and every
 * number in a sentence appears in a passage it cites, or is that passage's source year. It cannot see a flipped
 * direction or a wrong population.
 */
export function checkSentences(
  sentences: WrittenSentence[],
  passages: Passage[],
  years: Map<string, string> = new Map(),
  /** Where a name with a number in it may also be found: the question, and each source's title by source id. */
  names: { question?: string; titles?: Map<string, string> } = {},
): CheckResult {
  const byId = new Map(passages.map((p) => [p.id, p]));
  const numberCache = new Map<string, Set<string>>();
  const numbersOf = (p: Passage) => {
    let set = numberCache.get(p.id);
    if (!set) {
      set = passageNumbers(p.text);
      const y = years.get(p.sourceId);
      if (y) set.add(y);
      numberCache.set(p.id, set);
    }
    return set;
  };
  const issues: SentenceIssue[] = [];
  const numbersNotFound: NumberNotFound[] = [];
  const oneSourceConflicts: CheckResult['oneSourceConflicts'] = [];
  let cited = 0;
  let resolved = 0;

  sentences.forEach((s, sentenceIndex) => {
    const ids = citedIds(s);
    if (ids.length === 0) issues.push({ sentenceIndex, kind: 'no_citation' });
    const held: Passage[] = [];
    for (const id of ids) {
      cited++;
      const p = byId.get(id);
      if (p) {
        resolved++;
        held.push(p);
      } else {
        issues.push({ sentenceIndex, kind: 'unknown_passage', passageId: id });
      }
    }
    const text = stripCitations(s.text);
    const citedSources = new Set(held.map((p) => p.sourceId));
    if (citedSources.size === 1 && claimsTwoPartyConflict(text)) oneSourceConflicts.push({ sentenceIndex, sourceId: [...citedSources][0]! });
    const vouchers = [...held.map((p) => p.text), ...[...citedSources].map((id) => names.titles?.get(id) ?? ''), names.question ?? ''];
    const nameNums = nameNumbers(text, vouchers);
    for (const n of new Set(numbersIn(text))) {
      if (!nameNums.has(n) && !held.some((p) => numbersOf(p).has(n))) {
        numbersNotFound.push({ sentence: text, sentenceIndex, number: n, passageIds: ids });
      }
    }
  });

  return { ok: issues.length === 0, issues, numbersNotFound, citationCheck: { cited, resolved }, oneSourceConflicts };
}

/** A registry acronym as a pattern: whole word, a space and a hyphen alike ("FOURIER OLE" matches "FOURIER-OLE"). */
export function acronymPattern(acronym: string): RegExp {
  const body = acronym.trim().split(/[\s-]+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]+');
  // "SELECT-like criteria" borrows the name; it does not report the trial.
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}]|-like\\b)`, 'gu');
}

/**
 * A registry acronym usable as a name: trade-mark signs dropped ("LEADER®"), and only if it looks like an acronym
 * (two capitals, or a capital and a digit). "Imatinib" or "Bydureon" as an acronym would match every sentence on the drug.
 */
export function trialAcronym(acronym?: string): string | undefined {
  const a = acronym?.replace(/[®™©]/g, '').replace(/\s+/g, ' ').trim();
  if (!a || /^N\/A$/i.test(a) || a.length < 3) return undefined;
  const caps = a.match(/\p{Lu}/gu)?.length ?? 0;
  return caps >= 2 || (caps >= 1 && /\d/.test(a)) ? a : undefined;
}

/**
 * Sentences that name a trial we hold (its NCT id, or its registry acronym as a whole word, in its own capitals) but cite neither its
 * registry record nor a paper linked to it (contract item 20d). A warning, at most one per sentence. A name inside a
 * longer one ("FOURIER" in "FOURIER-OLE") counts as the longer only; a name two held trials share is not flagged.
 */
export function trialFlags(sentences: WrittenSentence[], sources: Source[]): TrialFlag[] {
  const trials = sources.flatMap((s) => (s.card.kind === 'trial' ? [{ nctId: s.card.nctId, acronym: trialAcronym(s.card.acronym) }] : []));
  const sourceOf = new Map<string, Source>();
  for (const s of sources) for (const p of s.passages) sourceOf.set(p.id, s);
  const ownOf = (nctId: string) => (s: Source) => (s.card.kind === 'trial' && s.card.nctId === nctId) || s.trialNctId === nctId;
  const flags: TrialFlag[] = [];
  sentences.forEach((s, sentenceIndex) => {
    const text = stripCitations(s.text);
    const hits: { nctId: string; start: number; end: number; name: string }[] = [];
    for (const t of trials) {
      for (const m of text.matchAll(new RegExp(`\\b${t.nctId}\\b`, 'g'))) hits.push({ nctId: t.nctId, start: m.index, end: m.index + m[0].length, name: t.nctId });
      if (t.acronym) {
        for (const m of text.matchAll(acronymPattern(t.acronym))) hits.push({ nctId: t.nctId, start: m.index, end: m.index + m[0].length, name: t.acronym });
      }
    }
    // A match inside a longer match is the longer name's; a name two trials share names neither.
    const kept = hits.filter((h) => !hits.some((o) => o !== h && o.start <= h.start && o.end >= h.end && o.end - o.start > h.end - h.start));
    const byName = new Map<string, Set<string>>();
    for (const h of kept) byName.set(h.name.toLowerCase(), (byName.get(h.name.toLowerCase()) ?? new Set()).add(h.nctId));
    const named = [...new Set(kept.filter((h) => byName.get(h.name.toLowerCase())!.size === 1).map((h) => h.nctId))];
    const cited = citedIds(s).flatMap((id) => (sourceOf.has(id) ? [sourceOf.get(id)!] : []));
    const missed = named.find((nctId) => !cited.some(ownOf(nctId)));
    if (missed) flags.push({ sentence: text, sentenceIndex, nctId: missed, passageIds: citedIds(s) });
  });
  return flags;
}
