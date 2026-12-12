import type { Passage, Report, WrittenSentence } from '@research-service/shared';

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

/** '17,604' → '17604'; '0.72' stays. A comma between digit groups of three is a thousands separator. */
function normaliseNumber(n: string): string {
  return /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(n) ? n.replace(/,/g, '') : n.replace(/,/g, '.');
}

export function numbersIn(text: string): string[] {
  return [...text.matchAll(NUMBER)].map((m) => normaliseNumber(m[0]));
}

/**
 * The code checks on the writer's sentences (no model): every sentence is cited, every cited id exists, and every
 * number in a sentence appears in a passage it cites. It cannot see a flipped direction or a wrong population.
 */
export function checkSentences(sentences: WrittenSentence[], passages: Passage[]): CheckResult {
  const byId = new Map(passages.map((p) => [p.id, p]));
  const numberCache = new Map<string, Set<string>>();
  const numbersOf = (p: Passage) => {
    let set = numberCache.get(p.id);
    if (!set) numberCache.set(p.id, (set = new Set(numbersIn(p.text))));
    return set;
  };
  const issues: SentenceIssue[] = [];
  const numbersNotFound: NumberNotFound[] = [];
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
    for (const n of new Set(numbersIn(text))) {
      if (!held.some((p) => numbersOf(p).has(n))) {
        numbersNotFound.push({ sentence: text, sentenceIndex, number: n, passageIds: ids });
      }
    }
  });

  return { ok: issues.length === 0, issues, numbersNotFound, citationCheck: { cited, resolved } };
}
