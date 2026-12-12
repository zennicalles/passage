// A disagreement claimed between two bodies of evidence, when every passage the sentence cites comes from one source.
// Found in a real report: "The mortality conclusions conflict: one meta-analysis reports ..., while another states
// ..." citing two passages of the same 2021 paper (the second was that paper's background on earlier trials).
// Code can decide it: the sentence claims a conflict between two parties, and its citations name only one source.
// A single source that itself reports a conflict ("trials have disagreed") is not flagged: the sentence must set
// one party against another ("one ... another", "a second", "the other").
import type { Passage, WrittenSentence } from '@research-service/shared';

const CONFLICT = /\b(conflict(s|ing|ed)?|disagree(s|d|ment)?|contradict(s|ed|ory|ion)?|inconsistent|at odds|diverge[sd]?|in contrast)\b/i;
const TWO_PARTIES = /\b(another|the other|a second|other (studies|trials|reviews|analyses|meta-analyses)|two (studies|trials|reviews|analyses|meta-analyses|sources|papers))\b/i;

export type OneSourceDisagreement = { sentenceIndex: number; sentence: string; sourceId: string; passageIds: string[] };

export function claimsTwoPartyConflict(text: string): boolean {
  return CONFLICT.test(text) && TWO_PARTIES.test(text);
}

export function disagreementsFromOneSource(sentences: WrittenSentence[], passages: Pick<Passage, 'id' | 'sourceId'>[]): OneSourceDisagreement[] {
  const sourceOf = new Map(passages.map((p) => [p.id, p.sourceId]));
  const out: OneSourceDisagreement[] = [];
  sentences.forEach((s, i) => {
    if (!claimsTwoPartyConflict(s.text)) return;
    const sources = new Set(s.passageIds.map((id) => sourceOf.get(id)).filter((x): x is string => !!x));
    if (sources.size === 1) out.push({ sentenceIndex: i, sentence: s.text, sourceId: [...sources][0]!, passageIds: s.passageIds });
  });
  return out;
}
