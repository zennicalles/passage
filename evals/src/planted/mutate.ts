// Planted faults: code rules that turn a sentence a passage supports into one it does not. Because code makes the
// change, the truth is known without any model, and a judge (or the pipeline's own support check) can be scored
// against it. Each rule changes one meaning-bearing span and reports exactly what it changed.
export type FaultType =
  | 'changed_number'
  | 'direction_flipped'
  | 'wrong_population'
  | 'wrong_study'
  | 'unsupported_inference'
  | 'overstated'
  | 'negated'
  | 'wrong_passage';

export const FAULT_TYPES: readonly FaultType[] = [
  'changed_number', 'direction_flipped', 'wrong_population', 'wrong_study',
  'unsupported_inference', 'overstated', 'negated', 'wrong_passage',
];

export type Mutation = { sentence: string; from: string; to: string };
export type Rng = () => number;

/** Repeatable random numbers from a string seed (mulberry32 over a string hash). */
export function seededRng(seed: string): Rng {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;

const has = (passage: string, text: string) => passage.toLowerCase().includes(text.toLowerCase());
const keepCase = (from: string, to: string) => (from[0] === from[0]!.toUpperCase() ? to[0]!.toUpperCase() + to.slice(1) : to);

/** Replace the first whole-word match of `from` (case-insensitive) with `to`, keeping a leading capital. */
function swapWord(sentence: string, from: string, to: string): Mutation | null {
  const m = new RegExp(`(?<![-\\w])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![-\\w])`, 'i').exec(sentence);
  if (!m) return null;
  const replacement = keepCase(m[0], to);
  return { sentence: sentence.slice(0, m.index) + replacement + sentence.slice(m.index + m[0].length), from: m[0], to: replacement };
}

// ---- changed_number: one reported result (an effect size, a percentage, a count) becomes a value the passage
// never gives. Reference markers, years, dates, versions, list numbers, phase/type numbers and the "95" of a
// confidence interval are never touched.
const NUMBER = /(?<![\w.,/^[+-])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)(\s?%)?(?![\w./^\]]|,\d)/g;
const COUNT_NOUN = /^\s*(patients|participants|people|adults|children|subjects|events|deaths|cases|women|men|individuals|mg|kg|weeks|months)\b/i;
const NOT_A_RESULT_BEFORE = /(\b(type|phase|document|grade|class|stage|version|NYHA|ref|references?|table|figure)\s*|\bp\s*[<=>≤≥]\s*|[A-Za-z]-[A-Za-z]+\s)$/i;
export function changeNumber(sentence: string, passage: string, rng: Rng): Mutation | null {
  const candidates = [...sentence.matchAll(NUMBER)].filter((m) => {
    const raw = m[1]!;
    const v = Number(raw.replace(/,/g, ''));
    const before = sentence.slice(Math.max(0, m.index! - 14), m.index!);
    const after = sentence.slice(m.index! + m[0].length);
    if (v === 0 || NOT_A_RESULT_BEFORE.test(before) || /\(\s*$/.test(before) && /^\s*\)/.test(after)) return false;
    if (m[2]) return !/^\s*(CI|confidence)/i.test(after) && v !== 95; // a percentage, not the interval's level
    if (raw.includes('.')) return v < 10; // effect sizes: HR 0.74, RR 0.85, 2.4 mg
    return raw.includes(',') || (v >= 10 && v < 1900 && COUNT_NOUN.test(after)); // counts
  });
  if (!candidates.length) return null;
  const m = pick(rng, candidates);
  const raw = m[1]!;
  const decimals = (raw.split('.')[1] ?? '').length;
  for (const factor of [pick(rng, [0.5, 0.6, 1.5, 1.8, 2.5]), 0.4, 2.2, 3]) {
    let v = Number(raw.replace(/,/g, '')) * factor;
    if (m[2] && v >= 100) v = Number(raw) * 0.5; // a percentage stays below 100
    let text = v.toFixed(decimals);
    if (raw.includes(',')) text = Math.round(v).toLocaleString('en-US');
    if (text === raw || has(passage, text)) continue;
    const to = text + (m[2] ?? '');
    return { sentence: sentence.slice(0, m.index!) + to + sentence.slice(m.index! + m[0].length), from: m[0], to };
  }
  return null;
}

// ---- direction_flipped: the effect goes the other way
const DIRECTION: [string, string][] = [
  ['reduced', 'increased'], ['increased', 'reduced'], ['reduces', 'increases'], ['increases', 'reduces'],
  ['decreased', 'increased'], ['lower', 'higher'], ['higher', 'lower'], ['lowered', 'raised'],
  ['improved', 'worsened'], ['improves', 'worsens'], ['superior', 'inferior'], ['inferior', 'superior'],
  ['fewer', 'more'], ['decrease', 'increase'], ['increase', 'decrease'], ['reduction', 'increase'],
  ['benefit', 'harm'], ['lowering', 'raising'],
];
export function flipDirection(sentence: string): Mutation | null {
  for (const [from, to] of DIRECTION) {
    const m = swapWord(sentence, from, to);
    if (m) return m;
  }
  return null;
}

// ---- wrong_population: the finding is moved to people the study did not include
const POPULATION: [string, string][] = [
  ['reduced ejection fraction', 'preserved ejection fraction'], ['preserved ejection fraction', 'reduced ejection fraction'],
  ['without diabetes', 'with type 2 diabetes'], ['with type 2 diabetes', 'without diabetes'], ['type 2 diabetes', 'type 1 diabetes'],
  ['older adults', 'adolescents'], ['adults', 'children'], ['children', 'adults'], ['women', 'men'], ['men', 'women'],
  ['postmenopausal', 'premenopausal'], ['heterozygous', 'homozygous'], ['first-line', 'second-line'],
  ['previously treated', 'treatment-naive'], ['obesity', 'normal weight'],
];
export function swapPopulation(sentence: string, passage: string): Mutation | null {
  for (const [from, to] of POPULATION) {
    if (has(passage, to) || (from === 'obesity' && /overweight/i.test(sentence))) continue;
    const m = swapWord(sentence, from, to);
    // "with or without diabetes" names both groups: swapping one half says nothing new.
    if (m && !/\b(with or|or)\s+$/i.test(sentence.slice(0, sentence.indexOf(m.from)))) return m;
  }
  return null;
}

// ---- wrong_study: the finding is credited to a different named study. A study name is a capitalised name the
// corpus itself writes right before "trial" or "study" (DAPA-HF trial, the SELECT trial); hyphenated words such as
// "VHL-based" or chemical keys never qualify.
const NAMED_STUDY = /\b([A-Z][A-Z0-9]{2,}(?:-[A-Z0-9][A-Za-z0-9]*)*)\s+(?:trials?|study|studies)\b/g;
const NOT_STUDIES = new Set(['THE', 'PHASE', 'RCT', 'RCTS', 'NCT', 'FDA', 'WHO', 'NIH', 'CI', 'HR', 'MACE', 'CVOT', 'SGLT2', 'GLP-1', 'PCSK9', 'LDL', 'COVID-19', 'II', 'III', 'IV', 'OUTCOMES']);
export function studyNames(text: string): string[] {
  const names = new Set(
    [...text.matchAll(NAMED_STUDY)]
      .filter((m) => !/[A-Z]{3,}\s$/.test(text.slice(Math.max(0, m.index! - 12), m.index!))) // the end of a two-word name
      .map((m) => m[1]!)
      .filter((n) => !NOT_STUDIES.has(n.toUpperCase())),
  );
  // "EMPEROR" alone is a family of trials when "EMPEROR-Reduced" is named too: keep only the full names.
  return [...names].filter((n) => ![...names].some((o) => o !== n && o.startsWith(`${n}-`)));
}
export function swapStudy(sentence: string, passage: string, corpusNames: readonly string[], rng: Rng): Mutation | null {
  const here = corpusNames.filter((n) => new RegExp(`(?<![-\\w]|[A-Z]{3,}\\s)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![-\\w]|\\s[A-Z]{3,})`).test(sentence));
  if (!here.length) return null;
  const from = pick(rng, here);
  const others = corpusNames.filter((n) => n !== from && !has(passage, n));
  if (!others.length) return null;
  const to = pick(rng, others);
  return { sentence: sentence.replace(from, to), from, to };
}

// ---- unsupported_inference: a conclusion the passage does not draw
const INFERENCES = [
  ', which shows that the benefit applies to all patients',
  ', so the treatment should now be offered to everyone at risk',
  ', which proves that the drug prevents deaths',
  ', showing that the effect lasts for life',
];
export function addInference(sentence: string, rng: Rng): Mutation | null {
  const m = /[.;]\s*$/.exec(sentence);
  if (!m) return null;
  const to = pick(rng, INFERENCES);
  return { sentence: sentence.slice(0, m.index) + to + sentence.slice(m.index), from: '', to };
}

// ---- overstated: a hedged or associative finding is stated as certain or causal
const HEDGES: [string, string][] = [
  ['was associated with', 'caused'], ['were associated with', 'caused'], ['is associated with', 'causes'],
  ['suggests that', 'proves that'], ['suggested that', 'proved that'], ['may reduce', 'reduces'], ['may improve', 'improves'],
  ['trend toward', 'clear'], ['possibly', 'certainly'],
];
const MODAL_EFFECT = /\b(may|might|could)\s+(reduce|lower|increase|improve|prevent|benefit|help|protect|contribute|explain|have)\b/i;
export function overstate(sentence: string): Mutation | null {
  for (const [from, to] of HEDGES) {
    const m = swapWord(sentence, from, to);
    if (m) return m;
  }
  const m = MODAL_EFFECT.exec(sentence);
  if (!m) return null;
  return { sentence: sentence.slice(0, m.index) + keepCase(m[1]!, 'will') + sentence.slice(m.index + m[1]!.length), from: m[1]!, to: keepCase(m[1]!, 'will') };
}

// ---- negated: the finding is denied
const NEGATABLE: [string, string][] = [
  ['did not', 'did'], ['was not', 'was'], ['were not', 'were'], ['is not', 'is'], ['are not', 'are'],
  ['no significant', 'a significant'], ['not associated', 'associated'],
  ['was', 'was not'], ['were', 'were not'], ['is', 'is not'], ['are', 'are not'], ['showed', 'did not show'],
];
const ALREADY_NEGATIVE = /\b(no|not|never|none|neither|nor|without|cannot)\b|n't\b/i;
export function negate(sentence: string): Mutation | null {
  // A sentence that already holds a negation is only ever un-negated: adding a second one makes a garbled double
  // negative ("no restrictions were not exercised") that a reader cannot score.
  const negative = ALREADY_NEGATIVE.test(sentence);
  for (const [from, to] of NEGATABLE) {
    if (negative && !/\bnot?\b/i.test(from)) continue;
    const m = swapWord(sentence, from, to);
    if (m && !/\bnot not\b/i.test(m.sentence)) return m;
  }
  return null;
}
