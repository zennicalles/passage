// The support judge: one sentence and the passages it cites in, one label out. The judge sees nothing else (no
// question, no report, no arm), so the same prompt serves the planted set, the blind readers and real reports.
// Any quote it gives is checked by code against the passages: a quote that is not there is reported, not trusted.
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const JUDGE_SYSTEM = `You check whether one sentence from a research report is supported by the passages it cites.
Judge only from the passages given, never from what you know about the topic.

Labels:
- supported: everything the sentence claims is stated in the passages or follows directly from them: its numbers, the direction of any effect, the population, the study it names, and how strongly it concludes.
- partly: the main claim is supported, but a detail is not: a number, a population, a named study, or a conclusion stronger than the passages draw.
- not: the main claim is not in the passages, or the passages say otherwise.

quote: the shortest exact span from one passage that decides your label, copied character for character. Use an empty string if nothing in the passages bears on the sentence.
reason: one short sentence.`;

export const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    label: { type: 'string', enum: ['supported', 'partly', 'not'] },
    quote: { type: 'string' },
    reason: { type: 'string' },
  },
  required: ['label', 'quote', 'reason'],
  additionalProperties: false,
} as const;

export const PROMPT_HASH = createHash('sha256').update(JUDGE_SYSTEM + JSON.stringify(JUDGE_SCHEMA)).digest('hex').slice(0, 16);

// Instrument 2 ('sources', 13 Dec): each passage comes with its source's line as the report page shows it beside the
// citation ("Title. Venue, year."), so a sentence that names its source by year, kind or title is checked against
// what the reader of the page sees. Figures from the two instruments are never compared with each other.
export const JUDGE_SYSTEM_SOURCES = `${JUDGE_SYSTEM}

Each passage comes with "source": the title, venue and year of the source it is from, as the report shows them beside the citation. A sentence's claims about its source (its year, title, venue or kind) may be checked against that line; everything else only against the passage text.`;
export const PROMPT_HASH_SOURCES = createHash('sha256').update(JUDGE_SYSTEM_SOURCES + JSON.stringify(JUDGE_SCHEMA)).digest('hex').slice(0, 16);
export type Instrument = 'passages' | 'sources';
export const instrumentOf = (i: JudgeInput): Instrument => (i.passages.some((p) => p.source !== undefined) ? 'sources' : 'passages');
export const systemFor = (i: JudgeInput) => (instrumentOf(i) === 'sources' ? JUDGE_SYSTEM_SOURCES : JUDGE_SYSTEM);
export const promptHashFor = (i: JudgeInput) => (instrumentOf(i) === 'sources' ? PROMPT_HASH_SOURCES : PROMPT_HASH);

export type JudgeInput = { id: string; sentence: string; passages: { id: string; text: string; source?: string }[] };
export const Verdict = z.object({ label: z.enum(['supported', 'partly', 'not']), quote: z.string(), reason: z.string() });
export type Verdict = z.infer<typeof Verdict>;

export function judgePrompt(input: JudgeInput): string {
  return JSON.stringify({ sentence: input.sentence, passages: input.passages.map((p) => (p.source === undefined ? { id: p.id, text: p.text } : { id: p.id, source: p.source, text: p.text })) });
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Whether the judge's quote really is in one of the passages (spacing and case ignored). An empty quote is null. */
export function quoteFound(verdict: Verdict, input: JudgeInput): boolean | null {
  if (!verdict.quote.trim()) return null;
  const q = squash(verdict.quote);
  return input.passages.some((p) => squash(p.text).includes(q) || (p.source !== undefined && squash(p.source).includes(q)));
}

export function parseVerdict(text: string): Verdict | null {
  try {
    const r = Verdict.safeParse(JSON.parse(text));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
