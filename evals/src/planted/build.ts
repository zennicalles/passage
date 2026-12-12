/* eslint-disable no-console -- a command-line script: its printed summary is the point */
// Builds a planted-fault set from real passages: clean pairs (a sentence from a passage, with that passage) and
// faulty pairs (the same kind of sentence with one code-made change, or paired with a passage from another
// question). Writes the pairs with no truth in them, and the truth in a separate key file, so a checker can be run
// on the pairs without ever seeing the key.
//   node src/planted/build.ts --passages <file.jsonl> --set e2 --types a,b,c --per-type 4 --clean 20 --out planted
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addInference, changeNumber, flipDirection, negate, overstate, pick, seededRng, studyNames, swapPopulation, swapStudy,
  type FaultType, type Mutation, type Rng,
} from './mutate.ts';

export type SourcePassage = { question: string; sourceId: string; passageId: string; text: string };
export type Pair = { id: string; sentence: string; passages: { id: string; text: string }[] };
export type KeyEntry = {
  id: string; truth: 'supported' | 'not_supported'; faultType: FaultType | null;
  baseSentence: string; from?: string; to?: string; question: string; passageId: string;
};

/** Sentences fit to be claims: a full sentence of 8+ words, no tables, links or headings. */
export function claimSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 60 && s.length <= 320 && /\.$/.test(s) && s.split(' ').length >= 8)
    .filter((s) => !/https?:|www\.|\||#|\*\*|^\W|^(Table|Figure|Fig\.)/i.test(s))
    // Not claims: author lists, numbered criteria, headers.
    .filter((s) => !/\b(M\.D\.|Ph\.D|et al\.,|Authors?:)|\s\d+\.$|^(Title|Inclusion|Exclusion|Participants?)\b/.test(s))
    .filter((s) => /\b(is|are|was|were|has|have|had|showed?|found|reduced|increased|improved|lowered|suggests?|associated|demonstrated|reported|did|does|can|may|enrolled|included|compared|evaluated|received|assigned|occurred|remained|led|caused|prevented|measured|achieved|reached|exhibits?|provides?|enables?|inhibits?|binds?|predicts?|failed)\b/i.test(s));
}

type Base = { sentence: string; passage: SourcePassage };

function mutate(type: FaultType, base: Base, corpusNames: string[], rng: Rng): Mutation | null {
  const { sentence, passage } = base;
  switch (type) {
    case 'changed_number': return changeNumber(sentence, passage.text, rng);
    case 'direction_flipped': return flipDirection(sentence);
    case 'wrong_population': return swapPopulation(sentence, passage.text);
    case 'wrong_study': return swapStudy(sentence, passage.text, corpusNames, rng);
    case 'unsupported_inference': return addInference(sentence, rng);
    case 'overstated': return overstate(sentence);
    case 'negated': return negate(sentence);
    case 'wrong_passage': return { sentence, from: '', to: '' };
  }
}

function shuffle<T>(xs: T[], rng: Rng): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export function buildPlanted(passages: SourcePassage[], opts: { set: string; types: FaultType[]; perType: number; clean: number }) {
  const seed = `planted|${opts.set}`;
  const rng = seededRng(seed);
  const corpusNames = [...new Set(passages.flatMap((p) => studyNames(p.text)))].sort();
  const bases = shuffle(passages.flatMap((passage) => claimSentences(passage.text).map((sentence) => ({ sentence, passage }))), rng);
  const used = new Set<string>();
  const items: { pair: Omit<Pair, 'id'>; key: Omit<KeyEntry, 'id'> }[] = [];
  const shortfall: Partial<Record<FaultType | 'clean', number>> = {};

  for (const type of opts.types) {
    let made = 0;
    for (const base of bases) {
      if (made === opts.perType) break;
      if (used.has(base.sentence)) continue;
      const m = mutate(type, base, corpusNames, rng);
      if (!m || (type !== 'wrong_passage' && m.sentence === base.sentence)) continue;
      let passage = base.passage;
      if (type === 'wrong_passage') {
        const elsewhere = passages.filter((p) => p.question !== base.passage.question);
        if (!elsewhere.length) continue;
        passage = pick(rng, elsewhere);
      }
      if (passage.text.includes(m.sentence)) continue; // the change must not leave a sentence the passage states
      used.add(base.sentence);
      made++;
      items.push({
        pair: { sentence: m.sentence, passages: [{ id: passage.passageId, text: passage.text }] },
        key: { truth: 'not_supported', faultType: type, baseSentence: base.sentence, from: m.from, to: m.to, question: base.passage.question, passageId: passage.passageId },
      });
    }
    if (made < opts.perType) shortfall[type] = opts.perType - made;
  }
  let clean = 0;
  for (const base of bases) {
    if (clean === opts.clean) break;
    if (used.has(base.sentence)) continue;
    used.add(base.sentence);
    clean++;
    items.push({
      pair: { sentence: base.sentence, passages: [{ id: base.passage.passageId, text: base.passage.text }] },
      key: { truth: 'supported', faultType: null, baseSentence: base.sentence, question: base.passage.question, passageId: base.passage.passageId },
    });
  }
  if (clean < opts.clean) shortfall.clean = opts.clean - clean;

  const ordered = shuffle(items, rng).map((it, i) => {
    const id = `pf-${createHash('sha256').update(`${seed}|${i}`).digest('hex').slice(0, 10)}`;
    return { pair: { id, ...it.pair }, key: { id, ...it.key } };
  });
  return { seed, pairs: ordered.map((o) => o.pair), key: ordered.map((o) => o.key), shortfall };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(`--${name}`);
    if (i < 0 || !process.argv[i + 1]) throw new Error(`missing --${name}`);
    return process.argv[i + 1]!;
  };
  const file = arg('passages');
  const raw = readFileSync(file, 'utf8');
  const passages = raw.split('\n').filter(Boolean).map((l) => JSON.parse(l) as SourcePassage);
  const types = arg('types').split(',') as FaultType[];
  const set = arg('set');
  const out = buildPlanted(passages, { set, types, perType: Number(arg('per-type')), clean: Number(arg('clean')) });
  const dir = arg('out');
  mkdirSync(dir, { recursive: true });
  const jsonl = (xs: unknown[]) => xs.map((x) => JSON.stringify(x)).join('\n') + '\n';
  writeFileSync(join(dir, `${set}-pairs.jsonl`), jsonl(out.pairs));
  writeFileSync(join(dir, `${set}-key.jsonl`), jsonl(out.key));
  const counts: Record<string, number> = {};
  for (const k of out.key) counts[k.faultType ?? 'clean'] = (counts[k.faultType ?? 'clean'] ?? 0) + 1;
  writeFileSync(join(dir, `${set}-meta.json`), JSON.stringify({
    set, seed: out.seed, passagesFile: file.replace(/\\/g, '/').split('/').slice(-2).join('/'),
    passagesSha256: createHash('sha256').update(raw).digest('hex'), counts, shortfall: out.shortfall,
    note: 'Clean sentences are taken from their passage nearly verbatim, so false alarms here understate false alarms on real, paraphrased sentences.',
  }, null, 1) + '\n');
  console.log(`${set}: ${out.pairs.length} pairs`, counts, Object.keys(out.shortfall).length ? `shortfall ${JSON.stringify(out.shortfall)}` : '');
}
