/* eslint-disable no-console */
// Counts, by code, the headline and answer sentences (section 0) that cite observational or mixed pooled evidence
// while the headline or answer also reports randomised evidence. A sentence is observational when a passage it cites
// names an observational design; randomised when it cites a trial's own source (its registry record or a linked
// paper) or a passage that says randomised, and none of its cited passages names an observational design.
// Defined before any run (docs/experiments/writer.md, "Randomised evidence leads the answer").
//   node --conditions=source evals/experiments/writer/design-check.ts <result.json> ...
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Source, WrittenSentence } from '@research-service/shared';
import { tierOf } from '../../../packages/research/src/write.ts';

export const OBSERVATIONAL = /\b(?:cohorts?|observational|retrospective|case[- ]control|non-?randomi[sz]ed|real[- ]world)\b/i;
const RANDOMISED = /randomi[sz]|\bRCTs?\b/i;

export interface DesignCount {
  answer: number;
  observational: number;
  randomised: number;
  besideRandomised: number;
  /** The counted sentences, each with the cited passages that name an observational design and the word matched. */
  counted: { text: string; passages: { id: string; word: string }[] }[];
}

export function designCount(sources: Source[], sentences: WrittenSentence[]): DesignCount {
  const passage = new Map(sources.flatMap((s) => s.passages.map((p) => [p.id, { s, text: p.text }] as const)));
  const answer = sentences.filter((x) => x.section === 0);
  const kind = answer.map((x) => {
    const cited = x.passageIds.flatMap((id) => passage.get(id) ?? []);
    const obsPassages = x.passageIds.flatMap((id) => {
      const m = OBSERVATIONAL.exec(passage.get(id)?.text ?? '');
      return m ? [{ id, word: m[0] }] : [];
    });
    const obs = obsPassages.length > 0;
    const own = cited.some((c) => ['registry_record', 'trial_linked_paper'].includes(tierOf(c.s)));
    return { obs, obsPassages, text: x.text, rct: !obs && (own || cited.some((c) => RANDOMISED.test(c.text))) };
  });
  const observational = kind.filter((k) => k.obs).length;
  const randomised = kind.filter((k) => k.rct).length;
  const counted = randomised ? kind.filter((k) => k.obs).map((k) => ({ text: k.text, passages: k.obsPassages })) : [];
  return { answer: answer.length, observational, randomised, besideRandomised: counted.length, counted };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let total = 0;
  for (const f of process.argv.slice(2)) {
    const r = JSON.parse(readFileSync(f, 'utf8')) as { sources: Source[]; sentences: WrittenSentence[] };
    const c = designCount(r.sources, r.sentences);
    total += c.besideRandomised;
    console.log(`${f}: answer ${c.answer} sentences, randomised ${c.randomised}, observational ${c.observational}, observational beside randomised ${c.besideRandomised}`);
    for (const k of c.counted) console.log(`  counted: ${k.passages.map((p) => `${p.id} ("${p.word}")`).join(', ')}: ${k.text}`);
  }
  console.log(`TOTAL observational beside randomised: ${total}`);
}
