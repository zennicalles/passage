import {
  PipelineStop,
  ProviderFailure,
  type ModelClient,
  type ModelRequest,
  type PipelineContext,
  type PipelineResult,
  type NamedStudy,
  type SearchRecord,
  type Source,
  type SourceTier,
  type WrittenSentence,
} from '@research-service/shared';
import { z } from 'zod';
import { acronymPattern, citedIds, readerLanguage, sourceYears, trialAcronym, unbackedKinds, type CheckResult } from './check.ts';
import { buildReport, checkReport, cleanTitle, COLUMN_LABELS, headerPassage, noEvidenceReport, phaseWords, venue, type TableCell, type TableRow } from './render.ts';
import { PIPELINE_LIMITS, byPriority, generate, key, must, parseJson } from './steps.ts';
import { TABLE_COLUMNS, WRITER_SYSTEM, WRITER_SYSTEM_DESIGN_RULE, writerPrompt, writerSchema, type TableColumn, type WriterSource } from './write-prompts.ts';

/**
 * The model's default effort. Effort low was tried first (no truncation at 16,000 tokens) but cost support: with the
 * old prompt, blind readers' supported share fell from 87% to 71% on Q2, Q5, Q7 (evals 2e22d74). Default effort needs
 * more output room for the new shape (thinking plus the answer). At 24,000 tokens 4 of 22 calls were cut off (thinking
 * ran past about 20,000 tokens), and Haiku 5.5 takes no thinking budget, so PIPELINE_LIMITS.writerMaxOutputTokens is
 * 32,000 (experiments/writer/INDEX.md, "Report shape" and "The new shape, reporting only"). Experiments may override both through WRITER_CALL.
 */
export const WRITER_EFFORT: ModelRequest['thinkingLevel'] = undefined;
export const WRITER_MAX_OUTPUT_TOKENS = PIPELINE_LIMITS.writerMaxOutputTokens;

export const WRITER_CALL: { maxOutputTokens?: number; thinkingLevel?: ModelRequest['thinkingLevel']; numbersInReask?: boolean; oldTrim?: boolean; designRule?: boolean } = {};

const clip = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n).trim();

const Sentence = z.object({ text: z.string().trim().min(1), passageIds: z.array(z.string()) });
const Cell = z.object({ text: z.string().trim(), passageIds: z.array(z.string()) });
const Paragraphs = z.array(z.object({ subheading: z.string().trim(), sentences: z.array(Sentence) }));
export const WriterOutput = z.object({
  headline: Sentence,
  answer: z.array(Sentence),
  studies: z.array(
    z.object({
      study: z.string().trim().min(1),
      sourceId: z.string(),
      designPopulation: Cell,
      intervention: Cell,
      primary: Cell,
      secondary: Cell,
    }),
  ),
  evidence: Paragraphs,
  safety: z.array(Sentence),
  limits: Paragraphs,
});
export type WriterOutput = z.infer<typeof WriterOutput>;

/** The report's headings, fixed by code. The table sits in section 1. */
export const REPORT_HEADINGS = ['', 'Key studies', 'The evidence', 'Safety', 'Where the studies differ, and their stated limits'] as const;
export const TABLE_SECTION = 1;

/**
 * What kind of evidence a source is: the source's own tier when research has set it, else the
 * same rule from the card and the registration link.
 */
export function tierOf(s: Source): SourceTier {
  if (s.tier) return s.tier;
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
    case 'other':
      return 'compound_record';
    case 'web':
      return 'web';
  }
}

/** A blog or newsletter page: shown to the writer last, and cut first when input must be cut. */
export function isBlog(s: Source): boolean {
  if (s.card.kind !== 'web') return false;
  const host = s.card.domain.toLowerCase();
  let path = '';
  try {
    path = new URL(s.url).pathname.toLowerCase();
  } catch {
    /* a bad URL is judged by its domain alone */
  }
  return /(^|\.)(substack|medium|wordpress|blogspot|tumblr)\.com$/.test(host) || /blog/.test(host) || /(^|\/)blogs?(\/|$)/.test(path);
}

/** The share of the writer's input the found named studies' sources may take ahead of the rest. */
export const NAMED_INPUT_SHARE = 0.3;

/** The writer's sources, cut to the input limit by dropping later passages first. Also returns the ids offered. */
export function writerInput(
  question: string,
  notMentioned: string[],
  allSources: Source[],
  named: readonly NamedStudy[] = [],
): { sources: WriterSource[]; passageIds: string[] } {
  const sources = [...allSources.filter((s) => !isBlog(s)), ...allSources.filter(isBlog)];
  const years = sourceYears(sources);
  const build = (keep: Set<string>): WriterSource[] =>
    sources
      .map((s) => {
        const ws: WriterSource = {
          id: s.id,
          title: cleanTitle(s.title),
          tier: tierOf(s),
          venue: venue(s),
          passages: s.passages.filter((p) => keep.has(p.id)).map((p) => ({ id: p.id, text: p.text })),
        };
        const y = years.get(s.id);
        if (y) ws.year = y;
        if (s.trialNctId) ws.trialNctId = s.trialNctId;
        if (s.card.kind === 'trial') ws.resultsPosted = /^\d{4}/.test(s.card.resultsFirstPosted ?? '');
        return ws;
      })
      .filter((s) => s.passages.length);
  // Trim order: a trial's linked papers first, all their passages, so a trial's own results survive the input
  // cap before reviews that quote them; then every other source by byPriority (each source's first passages first),
  // blogs last. byPriority itself belongs to the retrieval side and is left as it is.
  const linked = allSources.filter((s) => !isBlog(s) && tierOf(s) === 'trial_linked_paper');
  // Then the sources of the studies the task searched for by name, all their passages, so a study's result is not cut
  // while first passages of unrelated sources stay. A found study's own reports come first (records and papers before
  // web pages); then sources that only name a study (related: reviews, commentary, secondary papers), papers and
  // records before web pages. Together they take at most NAMED_INPUT_SHARE of the input; passages past that share
  // wait with the rest.
  const ownIds = new Set(named.filter((n) => n.status === 'found_cited' || n.status === 'found_not_cited').flatMap((n) => n.sourceIds));
  const relatedIds = new Set(named.flatMap((n) => n.relatedSourceIds ?? []).filter((id) => !ownIds.has(id)));
  const webLast = (a: Source, b: Source) => Number(a.family === 'web') - Number(b.family === 'web');
  const tier = (ids: Set<string>) => allSources.filter((s) => ids.has(s.id) && !isBlog(s) && !linked.includes(s)).sort(webLast);
  const namedSources = [...tier(ownIds), ...tier(relatedIds)];
  const namedFirst: string[] = [];
  let namedChars = 0;
  for (const s of namedSources)
    for (const p of s.passages) {
      if (namedChars + p.text.length > PIPELINE_LIMITS.writerMaxInputChars * NAMED_INPUT_SHARE) break;
      namedChars += p.text.length;
      namedFirst.push(p.id);
    }
  const rest = allSources.filter((s) => !isBlog(s) && !linked.includes(s));
  const head = [...byPriority(linked).map((p) => p.id), ...namedFirst];
  const taken = new Set(head);
  const ordered = [...head, ...[...byPriority(rest), ...byPriority(allSources.filter(isBlog))].map((p) => p.id).filter((id) => !taken.has(id))];
  let keep = new Set(ordered);
  let ws = build(keep);
  while (writerPrompt({ question, notMentioned, sources: ws }).length > PIPELINE_LIMITS.writerMaxInputChars && keep.size > 1) {
    keep = new Set(ordered.slice(0, Math.floor(keep.size * 0.9)));
    ws = build(keep);
  }
  return { sources: ws, passageIds: ws.flatMap((s) => s.passages.map((p) => p.id)) };
}

/** The writer's answer laid out for checking, storing and rendering. */
export interface LaidOut {
  headings: string[];
  /** Every sentence, and every filled table cell as a sentence ("DAPA-HF, Primary result: ..."), in report order. */
  sentences: WrittenSentence[];
  table: TableRow[];
  subheadings: Record<string, string>;
  /** Which table cell a sentence is, by sentence index. */
  cellAt: Map<number, { row: number; column: TableColumn }>;
}


/**
 * The trial a table row is, when code can tell: its source is the registry record or a linked paper, or its name holds
 * one held trial's acronym (the longest that matches: "FOURIER-OLE" is FOURIER OLE, not FOURIER).
 */
export function trialOf(study: string, source: Source | undefined, trials: Source[]): string | undefined {
  if (source?.card.kind === 'trial') return source.card.nctId;
  if (source?.trialNctId) return source.trialNctId;
  const hits = trials.flatMap((t) => {
    const acronym = t.card.kind === 'trial' ? trialAcronym(t.card.acronym) : undefined;
    const m = acronym ? [...study.matchAll(acronymPattern(acronym))][0] : undefined;
    return m && t.card.kind === 'trial' ? [{ nctId: t.card.nctId, length: m[0].length }] : [];
  });
  const longest = Math.max(0, ...hits.map((h) => h.length));
  const best = [...new Set(hits.filter((h) => h.length === longest).map((h) => h.nctId))];
  return best.length === 1 ? best[0] : undefined;
}

/**
 * A record's arm names, from its interventions' arm labels. The registry gives each intervention's arms as one string,
 * and an arm name can hold a comma, so a string is split at ", " only when every part starts like a name (a capital
 * or a digit): "Dexamethasone 12 mg, Dexamethasone 6 mg" splits, "Placebo, then open-label drug" does not.
 */
function armsOf(interventions: readonly { armGroupLabels?: string }[]): string[] {
  const arms = interventions.flatMap((i) => {
    const label = i.armGroupLabels?.trim();
    if (!label) return [];
    const parts = label.split(', ').map((x) => x.trim());
    return parts.length > 1 && parts.every((x) => /^[\p{Lu}\d]/u.test(x)) ? parts : [label];
  });
  return [...new Set(arms)];
}

/** Design and intervention cells built from a registry record's own fields, each citing the passage that holds them. */
function registryCells(trial: Source): Partial<Record<TableColumn, TableCell>> {
  const c = trial.card;
  if (c.kind !== 'trial') return {};
  const header = headerPassage(trial);
  if (!header) return {};
  const out: Partial<Record<TableColumn, TableCell>> = {};
  const phase = phaseWords(c.phase);
  const size = c.enrollmentCount !== undefined ? `${c.enrollmentCount.toLocaleString('en-GB')} ${c.enrollmentType === 'estimated' ? 'planned' : 'enrolled'}` : undefined;
  const design = [phase ? phase[0]!.toUpperCase() + phase.slice(1) : undefined, size].filter(Boolean).join(', ');
  const conditions = c.conditions?.trim() ? clip(c.conditions, 120) : undefined;
  if (design || conditions) out.designPopulation = { text: [design, conditions].filter(Boolean).join('; '), passageIds: [header.id], byCode: true };
  const names = [...new Set((c.interventions ?? []).map((i) => i.name.trim()).filter(Boolean))];
  // One drug in every arm ("Dexamethasone" at 12 mg against 6 mg): the comparison is between the arms, so name them.
  const arms = names.length === 1 ? armsOf(c.interventions ?? []) : [];
  const shown = arms.length >= 2 ? arms : names;
  const holder = trial.passages.find((p) => shown.length && shown.every((n) => p.text.includes(n)));
  if (shown.length && holder) out.intervention = { text: shown.join(' vs '), passageIds: [holder.id], byCode: true };
  return out;
}

/**
 * The writer's answer as headings, sentences and the table. Headings are fixed by code. On a row that is a trial we
 * hold a registry record for, code fills design and intervention from the record; the model fills only the results.
 */
export function layOut(out: WriterOutput, sources: Source[]): LaidOut {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const trials = sources.filter((s) => s.card.kind === 'trial');
  const sentences: WrittenSentence[] = [];
  const subheadings: Record<string, string> = {};
  const cellAt = new Map<number, { row: number; column: TableColumn }>();
  const put = (section: number, paragraph: number, s: { text: string; passageIds: string[] }) =>
    sentences.push({ text: s.text, passageIds: s.passageIds, section, paragraph });

  put(0, 0, out.headline);
  for (const s of out.answer.slice(0, 3)) put(0, 1, s);

  const table: TableRow[] = out.studies.slice(0, 6).map((r, row) => {
    const nctId = trialOf(r.study, byId.get(r.sourceId), trials);
    const registry = nctId ? trials.find((t) => t.card.kind === 'trial' && t.card.nctId === nctId) : undefined;
    const coded = registry ? registryCells(registry) : {};
    const cells = Object.fromEntries(TABLE_COLUMNS.map((c) => [c, coded[c] ?? { text: r[c].text, passageIds: r[c].passageIds }])) as Record<TableColumn, TableCell>;
    for (const column of TABLE_COLUMNS) {
      const cell = cells[column];
      if (!cell.text) continue;
      cellAt.set(sentences.length, { row, column });
      put(TABLE_SECTION, row, { text: `${r.study}, ${COLUMN_LABELS[column]}: ${cell.text}`, passageIds: cell.passageIds });
    }
    const ownSourceIds = nctId ? sources.filter((s) => (s.card.kind === 'trial' && s.card.nctId === nctId) || s.trialNctId === nctId).map((s) => s.id) : [];
    return { study: r.study, ...(nctId ? { nctId } : {}), ownSourceIds, cells };
  });

  const paragraphs = (section: number, paras: WriterOutput['evidence']) =>
    paras.forEach((p, i) => {
      if (p.subheading) subheadings[`${section}.${i}`] = p.subheading;
      for (const s of p.sentences) put(section, i, s);
    });
  paragraphs(2, out.evidence);
  for (const s of out.safety) put(3, 0, s);
  paragraphs(4, out.limits);
  return { headings: [...REPORT_HEADINGS], sentences, table, subheadings, cellAt };
}

/** The report without these sentences: a prose sentence is left out, a table cell is emptied. */
export function without(laid: LaidOut, drop: Set<number>): LaidOut {
  const table = laid.table.map((r) => ({ ...r, cells: { ...r.cells } }));
  for (const i of drop) {
    const at = laid.cellAt.get(i);
    if (at) table[at.row]!.cells[at.column] = { text: '', passageIds: [] };
  }
  const cellAt = new Map<number, { row: number; column: TableColumn }>();
  const sentences: WrittenSentence[] = [];
  laid.sentences.forEach((s, i) => {
    if (drop.has(i)) return;
    const at = laid.cellAt.get(i);
    if (at) cellAt.set(sentences.length, at);
    sentences.push(s);
  });
  return { ...laid, sentences, table, cellAt };
}

/** A sentence as the re-ask quotes it. */
const quote = (text: string) => `"${text.length > 140 ? `${text.slice(0, 137)}...` : text}"`;

/** A year (1900-2099) standing alone as a number. */
const YEAR = /^(?:19|20)\d\d$/;
/**
 * A year that describes a source: "a 2023 meta-analysis", "the 2021 review", "(2021)". Only these ask for the re-ask; a
 * year that is data ("coverage in 2024") not found in its cited passages stays a flagged number, as every number does
 * (asking about every number doubled the re-ask rate: experiments/writer/INDEX.md, "Numbers not found join the one re-ask").
 */
const SOURCE_YEAR = /\b(?:a|an|the|this|that|its)\s+((?:19|20)\d\d)\s+(?:[\w-]+\s+){0,2}?(?:meta-?analys[ie]s|(?:systematic\s+)?reviews?|stud(?:y|ies)|trials?|papers?|analys[ie]s|reports?|preprints?|articles?|guidelines?|surveys?|cohorts?|statements?|updates?)\b|\(((?:19|20)\d\d)\)/gi;

/**
 * What a sentence says about its sources must be backed (experiments/writer/INDEX.md, "The new shape, reporting only", round 3). A year must be in a cited passage or be a
 * cited source's trusted year (the number check already accepts exactly those, so a year it reports is a guessed
 * one); a kind word ("meta-analysis", "randomised", "preprint") must be in a cited source's title or passage, or its
 * tier; "peer-reviewed" never is.
 */
export function sourceWordProblems(laid: LaidOut, sources: Source[], check?: CheckResult): { years: Map<number, string[]>; kinds: Map<number, string[]> } {
  const years = new Map<number, string[]>();
  for (const n of check?.numbersNotFound ?? []) {
    if (!YEAR.test(n.number)) continue;
    const text = laid.sentences[n.sentenceIndex]?.text ?? '';
    const describing = [...text.matchAll(SOURCE_YEAR)].map((m) => m[1] ?? m[2]);
    if (!describing.includes(n.number)) continue;
    const list = years.get(n.sentenceIndex) ?? [];
    if (!list.includes(n.number)) list.push(n.number);
    years.set(n.sentenceIndex, list);
  }
  const sourceOf = new Map(sources.flatMap((src) => src.passages.map((p) => [p.id, src] as const)));
  const kinds = new Map<number, string[]>();
  laid.sentences.forEach((s, i) => {
    const cited = [...new Set(citedIds(s).flatMap((id) => sourceOf.get(id) ?? []))].map((src) => ({
      title: src.title,
      tier: tierOf(src),
      passages: src.passages.filter((p) => citedIds(s).includes(p.id)).map((p) => p.text),
    }));
    const words = unbackedKinds(s.text, cited);
    if (words.length) kinds.set(i, words);
  });
  return { years, kinds };
}

/**
 * What the re-ask tells the writer was wrong: every failure in one list, so a report never costs more than one extra
 * writer call. The sentences are quoted, since the writer's output has no sentence numbers.
 */
export function problemsOf(parsedOk: boolean, laid?: LaidOut, check?: CheckResult, numbers = false, sources: Source[] = []): string[] {
  if (!parsedOk || !laid) return ['The answer was not valid JSON in the required shape.'];
  const text = (i: number) => quote(laid.sentences[i]?.text ?? '');
  const words = sourceWordProblems(laid, sources, check);
  return [
    ...(check?.issues ?? []).map((i) =>
      i.kind === 'no_citation'
        ? `${text(i.sentenceIndex)} cites no passage. Cite the passages that support it, or leave it out (an unsupported table cell stays empty).`
        : `${text(i.sentenceIndex)} cites ${i.passageId}, which is not one of the passages given.`,
    ),
    ...(check?.oneSourceConflicts ?? []).map(
      (c) =>
        `${text(c.sentenceIndex)} sets one study against another but cites only source ${c.sourceId}. Cite both sides, or describe what that one source reports without calling it a disagreement.`,
    ),
    ...laid.sentences.flatMap((s) => {
      const words = readerLanguage(s.text);
      return words ? [`${quote(s.text)} speaks of "${words}". Write for the reader: say what the evidence shows, or leave the point out.`] : [];
    }),
    ...[...words.years].map(
      ([i, ys]) =>
        `${text(i)} gives the year ${listNumbers(ys)}, which is neither in its cited passages nor the year of a source it cites. Give a source's year only as the source list gives it, or leave the year out.`,
    ),
    ...[...words.kinds].map(
      ([i, ws]) =>
        `${text(i)} calls a source "${ws.join('", "')}", which neither its title nor the cited passages say${ws.some((w) => /peer/i.test(w)) ? ' (never call a source peer-reviewed)' : ''}. Describe a source only as its title or passages do, or leave the description out.`,
    ),
    ...(numbers ? numbersByStatement(check) : []).map(
      ({ index, numbers: ns, passageIds }) =>
        `${text(index)} gives ${listNumbers(ns)}, which none of its cited passages (${passageIds.join(', ')}) holds. Cite the passage that holds ${ns.length === 1 ? 'it' : 'them'}, or leave ${ns.length === 1 ? 'it' : 'them'} out.`,
    ),
  ];
}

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

const listNumbers = (ns: string[]) => (ns.length === 1 ? ns[0]! : `${ns.slice(0, -1).join(', ')} and ${ns.at(-1)}`);

/** The re-ask after a first answer cut off at the length limit. */
export const CUT_OFF_PROBLEM =
  'The answer was cut off at the length limit and could not be read. Write a shorter report: fewer and shorter sentences, each fact once.';

/**
 * The writing half: selected evidence and the question in, the checked report out. research() (or a loop arm)
 * gathers the evidence; this writes it, checks every sentence and renders the report.
 */
export interface Evidence {
  question: string;
  sources: Source[];
  /** Entities the question names that no kept result mentions. */
  notMentioned: string[];
  /** Retrieval was cut short (searches skipped near the cap): the report says it is partial. */
  partial: boolean;
  /** Every search made (family, query, status, result count, round), for the "as of" line. */
  searches?: SearchRecord[];
  /** When retrieval ended (ISO time). Without it, the time writing starts. */
  searchedAt?: string;
  /** The studies the system set out to find, with the retrieval side's statuses; writing marks the cited ones. */
  namedStudies?: NamedStudy[];
  /** Every search ran and nothing was kept; the report is written by code with no writer call. */
  noEvidence?: true;
}

/**
 * The studies the task searched for by name and found, for the writer: only those with a source the writer holds, and
 * only their held sources. Nothing when the named-study search did not run.
 */
export function searchedFor(named: readonly NamedStudy[] | undefined, held: readonly { id: string }[]): { name: string; sourceIds: string[] }[] {
  const ids = new Set(held.map((s) => s.id));
  return (named ?? [])
    .filter((n) => n.status === 'found_cited' || n.status === 'found_not_cited')
    .map((n) => ({ name: n.name, sourceIds: n.sourceIds.filter((id) => ids.has(id)) }))
    .filter((n) => n.sourceIds.length);
}

export async function writeReport(ctx: PipelineContext, evidence: Evidence, writer: ModelClient = ctx.model): Promise<PipelineResult> {
  // Every search ran and nothing was kept. The report is written by code; no writer call is made.
  if (evidence.noEvidence) {
    return noEvidenceReport({
      question: evidence.question,
      searches: evidence.searches ?? [],
      searchedAt: evidence.searchedAt ?? new Date().toISOString(),
      notMentioned: evidence.notMentioned,
      ...(evidence.namedStudies ? { namedStudies: evidence.namedStudies } : {}),
      ...(ctx.options.dateRange ? { dateRange: ctx.options.dateRange } : {}),
    });
  }
  const { sources, notMentioned } = evidence;
  const searchedAt = evidence.searchedAt ?? new Date().toISOString();
  // WRITER_CALL.oldTrim reproduces the trim before named studies got priority, for experiments only.
  const input = writerInput(clip(evidence.question, 2000), notMentioned, sources, WRITER_CALL.oldTrim ? [] : (evidence.namedStudies ?? []));
  await ctx.progress.stage('writing', `Writing the report from ${input.sources.length} sources`);
  let written: LaidOut | undefined;
  let problems: string[] = [];
  // Off: numbers not found joining the re-ask cut them only 60 -> 52 on 20 reports while the re-ask rate went
  // 45% -> 90% and mean writer time 46 -> 62 s (experiments/writer/INDEX.md, "Numbers not found join the one re-ask"). Kept as a switch
  // for experiments.
  const numbersInReask = WRITER_CALL.numbersInReask ?? false;
  // A first answer cut off at the length limit is asked again at effort low, which bounds the thinking, so the task
  // ends with a report rather than failing after its searches were paid for. Effort low cost support (experiments/writer/INDEX.md, "The new
  // shape, reporting only"), so it is the fallback only, and the report records it.
  let fallback = false;
  // A first answer that fitted is a report we hold: if the re-ask is cut off, fails or is unusable, the report is the
  // first answer with the faults the last answer would lose taken out, never a failed task after the searches are paid.
  let firstAnswer: { laid: LaidOut; drop: Set<number> } | undefined;
  let usedFirst = false;
  for (const attempt of [0, 1]) {
    const effort = fallback ? 'low' : (WRITER_CALL.thinkingLevel ?? WRITER_EFFORT);
    const request: ModelRequest = {
      system: WRITER_CALL.designRule ? WRITER_SYSTEM_DESIGN_RULE : WRITER_SYSTEM,
      prompt: writerPrompt({ question: clip(evidence.question, 2000), notMentioned, sources: input.sources, studiesSearchedFor: searchedFor(evidence.namedStudies, input.sources), problems }),
      maxOutputTokens: WRITER_CALL.maxOutputTokens ?? WRITER_MAX_OUTPUT_TOKENS,
      ...(effort ? { thinkingLevel: effort } : {}),
      responseSchema: writerSchema(input.passageIds, input.sources.map((s) => s.id)),
    };
    const step = key('write', 1, attempt);
    const outcome = await ctx
      .runStep({
        key: step,
        kind: 'model',
        worstCaseUsd: writer.worstCaseUsd(request),
        fromWriterReserve: true,
        run: (signal) => generate(ctx, request, signal, writer),
      })
      .catch((e: unknown) => {
        // A first answer cut off at the length limit is asked again, shorter. A re-ask that fails falls back to a first
        // answer we hold.
        if (attempt === 0 && e instanceof ProviderFailure && e.kind === 'truncated') return 'cut_off' as const;
        if (attempt === 1 && firstAnswer && e instanceof ProviderFailure) return 'reask_failed' as const;
        throw e;
      });
    // A re-ask that failed, or that the budget skipped, leaves the first answer.
    if (outcome === 'reask_failed' || (attempt === 1 && firstAnswer && outcome !== 'cut_off' && outcome.status !== 'done')) break;
    if (outcome === 'cut_off') {
      problems = [CUT_OFF_PROBLEM];
      fallback = true;
      continue;
    }
    const res = await must(Promise.resolve(outcome), step);
    const parsed = WriterOutput.safeParse(parseJson(res.text));
    const laid = parsed.success ? layOut(parsed.data, sources) : undefined;
    const check = laid ? checkReport({ sentences: laid.sentences, sources, question: evidence.question, table: laid.table, tableSection: TABLE_SECTION }) : undefined;
    if (laid && check) {
      // An uncited table cell is emptied rather than failing the report; an uncited sentence still fails it.
      const emptyCells = check.issues.filter((i) => i.kind === 'no_citation' && laid.cellAt.has(i.sentenceIndex)).map((i) => i.sentenceIndex);
      const fatal = check.issues.filter((i) => !emptyCells.includes(i.sentenceIndex));
      const unread = laid.sentences.flatMap((s, i) => (readerLanguage(s.text) ? [i] : []));
      const conflicts = check.oneSourceConflicts.map((c) => c.sentenceIndex);
      // A kind word nothing backs is dropped with its sentence after the re-ask; a guessed year asks for the re-ask
      // but, like any number not found, stays flagged if it survives it.
      const words = sourceWordProblems(laid, sources, check);
      const soft = [...emptyCells, ...unread, ...conflicts, ...words.kinds.keys()];
      // A number no cited passage holds asks for the one re-ask too when the switch is on, but a sentence that still has one after it
      // stays, flagged, as before: a warning, not a reason to drop the claim.
      const numbersAsk = (numbersInReask && check.numbersNotFound.length > 0) || words.years.size > 0;
      if (!fatal.length && (attempt === 1 || (!soft.length && !numbersAsk))) {
        // On the last answer the soft faults are taken out: one-source "disagreements", reader-facing slips, uncited cells.
        written = without(laid, new Set(soft));
        break;
      }
      if (attempt === 0) firstAnswer = { laid, drop: new Set([...fatal.map((i) => i.sentenceIndex), ...soft]) };
    }
    problems = problemsOf(parsed.success, laid, check, numbersInReask, sources);
  }
  if (!written && firstAnswer) {
    const kept = without(firstAnswer.laid, firstAnswer.drop);
    if (kept.sentences.length) {
      written = kept;
      usedFirst = true;
    }
  }
  if (!written) throw new PipelineStop('invalid_output', 'check-1-00');
  await ctx.progress.stage('checking', 'Checking every citation and number');
  const final = written;
  const note = evidence.partial
    ? 'This report is partial: the task neared its spending cap, so some searches were skipped and the report was written from the sources already found.'
    : undefined;
  const { report } = await must(
    ctx.runStep({
      key: 'check-1-00',
      kind: 'code',
      worstCaseUsd: 0,
      run: async () => ({
        value: buildReport({
          headings: final.headings,
          sentences: final.sentences,
          table: final.table,
          tableSection: TABLE_SECTION,
          subheadings: final.subheadings,
          boldFirst: true,
          sources,
          question: evidence.question,
          ...(evidence.searches ? { searches: evidence.searches, searchedAt } : {}),
          ...(ctx.options.dateRange ? { dateRange: ctx.options.dateRange } : {}),
          ...(evidence.namedStudies ? { namedStudies: evidence.namedStudies } : {}),
          ...(note ? { note } : {}),
        }),
        costUsd: 0,
      }),
    }),
    'check-1-00',
  );
  // The report was written on the low-effort re-ask after a cut-off first answer.
  if (fallback) report.writerFallback = 'effort_low';
  // The re-ask was cut off or unusable: the report is the first answer, its uncited sentences dropped, numbers flagged.
  if (usedFirst) report.writerFallback = 'first_answer';
  return {
    outcome: evidence.partial ? 'complete_partial' : 'complete',
    report,
    sources,
    sentences: final.sentences,
    headings: final.headings,
  };
}
