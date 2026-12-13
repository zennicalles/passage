// The writer's experiment arms, kept out of the product. replay-writer.ts sets them through WRITER_CALL (src/write.ts),
// the writer's one override for experiments; none of them is shipped.
import type { NamedStudy } from '@research-service/shared';
import type { CheckResult } from '../../../packages/research/src/check.ts';
import { PROMPT_LAYOUT_VERSION, promptHash } from '../../../packages/research/src/prompts.ts';
import { WRITER_SYSTEM, writerSchema } from '../../../packages/research/src/write-prompts.ts';
import { listNumbers, quote, type LaidOut } from '../../../packages/research/src/write.ts';

/** The rule on weighing designs, as added to the answer's instructions. */
const DESIGN_RULE =
  '   When the passages hold randomised evidence on the comparison the question asks about (a randomised trial\'s record or paper, or a meta-analysis of randomised trials only), the headline and answer report that randomised evidence. A finding from observational studies, or from a meta-analysis that pools observational studies with trials, does not go in the headline or answer: put it under limits, beside the randomised estimate of the same outcome, naming its design as its passage gives it (for example "cohort studies").\n';

/**
 * The writer's instructions with one rule added on weighing designs: where randomised evidence on the question's
 * comparison is held, the headline and answer report it, and observational or mixed pooled findings go under limits,
 * named by design. Tested and not shipped (docs/experiments/writer.md, "W11").
 */
export const DESIGN_RULE_SYSTEM = WRITER_SYSTEM.replace(
  'never join findings from different studies into one claim.\n',
  `never join findings from different studies into one claim.\n${DESIGN_RULE}`,
);

/** The design-rule prompt's hash, as the INDEX's prompt-versions table records it (ec4252c857e5). */
export const DESIGN_RULE_HASH = promptHash(PROMPT_LAYOUT_VERSION, DESIGN_RULE_SYSTEM, JSON.stringify(writerSchema(['P1'])));

/** The trim before named studies got priority (W8, W10's old arm): no named studies go first. */
export const oldTrim = (): NamedStudy[] => [];

/** Numbers not found, grouped by the sentence (or table row label) they were found in, in sentence order. */
function numbersByStatement(check?: CheckResult): { index: number; numbers: string[]; passageIds: string[] }[] {
  const by = new Map<string, { index: number; numbers: string[]; passageIds: string[] }>();
  for (const n of check?.numbersNotFound ?? []) {
    const k = `${n.sentenceIndex}\u0000${n.sentence}`;
    const e = by.get(k) ?? { index: n.sentenceIndex, numbers: [], passageIds: n.passageIds };
    if (!e.numbers.includes(n.number)) e.numbers.push(n.number);
    by.set(k, e);
  }
  return [...by.values()].sort((a, b) => a.index - b.index);
}

/**
 * Numbers not found join the one re-ask (W5's switch, not shipped): one problem per sentence, in sentence order, after
 * the product's own problems.
 */
export function numberProblems(laid: LaidOut, check: CheckResult): string[] {
  const text = (i: number) => quote(laid.sentences[i]?.text ?? '');
  return numbersByStatement(check).map(
    ({ index, numbers: ns, passageIds }) =>
      `${text(index)} gives ${listNumbers(ns)}, which none of its cited passages (${passageIds.join(', ')}) holds. Cite the passage that holds ${ns.length === 1 ? 'it' : 'them'}, or leave ${ns.length === 1 ? 'it' : 'them'} out.`,
  );
}
