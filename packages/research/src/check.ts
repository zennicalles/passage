import type { Passage, Report, Source, WrittenSentence } from '@research-service/shared';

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

/** A label, not a value: 'type 2 diabetes', 'phase 3', 'stage 4', 'grade 3', 'class 2'. */
const LABEL_NUMBER = /\b(?:type|phase|stage|grade|class)\s+(\d+)\b/giu;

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
  const joined = text.replace(SPACED_THOUSANDS, (m) => m.replace(/[ \u00a0\u2009\u202f]/g, ''));
  const labels = joined.replace(LABEL_NUMBER, (m) => m.replace(/\d+/, ''));
  return [...labels.matchAll(NUMBER)].map((m) => normaliseNumber(m[0]));
}

/** Everything a passage can vouch for: its digits (split and joined), the numbers it writes as words. */
function passageNumbers(text: string): Set<string> {
  const joined = text.replace(SPACED_THOUSANDS, (m) => m.replace(/[ \u00a0\u2009\u202f]/g, ''));
  return new Set([
    ...[...text.matchAll(NUMBER)].map((m) => normaliseNumber(m[0])),
    ...[...joined.matchAll(NUMBER)].map((m) => normaliseNumber(m[0])),
    ...wordNumbers(text),
  ]);
}

/**
 * Each source's year, as the writer is shown it (not for web pages, whose dates are unreliable), so "a 2024
 * meta-analysis" is checked against the cited source's own date.
 */
export function sourceYears(sources: Source[]): Map<string, string> {
  const years = new Map<string, string>();
  for (const s of sources) {
    const y = s.card.kind === 'web' ? undefined : /^(\d{4})/.exec(s.publicationDate ?? '')?.[1];
    if (y) years.set(s.id, y);
  }
  return years;
}

/**
 * The code checks on the writer's sentences (no model): every sentence is cited, every cited id exists, and every
 * number in a sentence appears in a passage it cites, or is that passage's source year. It cannot see a flipped
 * direction or a wrong population.
 */
export function checkSentences(sentences: WrittenSentence[], passages: Passage[], years: Map<string, string> = new Map()): CheckResult {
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
    for (const n of new Set(numbersIn(text))) {
      if (!held.some((p) => numbersOf(p).has(n))) {
        numbersNotFound.push({ sentence: text, sentenceIndex, number: n, passageIds: ids });
      }
    }
  });

  return { ok: issues.length === 0, issues, numbersNotFound, citationCheck: { cited, resolved }, oneSourceConflicts };
}
