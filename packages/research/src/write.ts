import { PipelineStop, ProviderFailure, type ModelClient, type ModelRequest, type PipelineContext, type NamedStudy, type PipelineResult, type SearchRecord, type Source, type WrittenSentence } from '@research-service/shared';
import { z } from 'zod';
import { checkSentences, sourceYears, type CheckResult } from './check.ts';
import { buildReport, noEvidenceReport, venue } from './render.ts';
import { PIPELINE_LIMITS, byPriority, generate, key, must, parseJson } from './steps.ts';
import { WRITER_SYSTEM, writerPrompt, writerSchema, type WriterSource } from './write-prompts.ts';

const clip = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n).trim();

const WriterOutput = z.object({
  headings: z.array(z.string()).min(1),
  sentences: z
    .array(
      z.object({
        text: z.string().trim().min(1),
        passageIds: z.array(z.string()),
        section: z.number().int().nonnegative(),
        paragraph: z.number().int().nonnegative(),
      }),
    )
    .min(1),
});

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

/** The writer's sources, cut to the input limit by dropping later passages first. Also returns the ids offered. */
export function writerInput(
  question: string,
  notMentioned: string[],
  allSources: Source[],
): { sources: WriterSource[]; passageIds: string[] } {
  const sources = [...allSources.filter((s) => !isBlog(s)), ...allSources.filter(isBlog)];
  const years = sourceYears(sources);
  const build = (keep: Set<string>): WriterSource[] =>
    sources
      .map((s) => {
        const ws: WriterSource = {
          id: s.id,
          title: s.title,
          kind: s.card.kind,
          venue: venue(s),
          passages: s.passages.filter((p) => keep.has(p.id)).map((p) => ({ id: p.id, text: p.text })),
        };
        const y = years.get(s.id);
        if (y) ws.year = y;
        return ws;
      })
      .filter((s) => s.passages.length);
  const ordered = [...byPriority(allSources.filter((s) => !isBlog(s))), ...byPriority(allSources.filter(isBlog))].map((p) => p.id);
  let keep = new Set(ordered);
  let ws = build(keep);
  while (writerPrompt({ question, notMentioned, sources: ws }).length > PIPELINE_LIMITS.writerMaxInputChars && keep.size > 1) {
    keep = new Set(ordered.slice(0, Math.floor(keep.size * 0.9)));
    ws = build(keep);
  }
  return { sources: ws, passageIds: ws.flatMap((s) => s.passages.map((p) => p.id)) };
}

/** What the re-ask tells the writer was wrong. */
function problemsOf(parsedOk: boolean, check?: CheckResult): string[] {
  if (!parsedOk) return ['The answer was not valid JSON in the required shape.'];
  return [
    ...(check?.issues ?? []).map((i) =>
      i.kind === 'no_citation'
        ? `Sentence ${i.sentenceIndex} cites no passage.`
        : `Sentence ${i.sentenceIndex} cites ${i.passageId}, which is not one of the passages given.`,
    ),
    ...(check?.oneSourceConflicts ?? []).map(
      (c) =>
        `Sentence ${c.sentenceIndex} sets one study against another but cites only source ${c.sourceId}. Cite both sides, or describe what that one source reports without calling it a disagreement.`,
    ),
  ];
}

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
  /** The studies the system set out to find, with research's statuses; writing marks the cited ones. */
  namedStudies?: NamedStudy[];
  /** Item 22: every search ran and nothing was kept; the report is written by code with no writer call. */
  noEvidence?: true;
}

export async function writeReport(ctx: PipelineContext, evidence: Evidence, writer: ModelClient = ctx.model): Promise<PipelineResult> {
  // Item 22: every search ran and nothing was kept. The report is written by code; no writer call is made.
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
  const input = writerInput(clip(evidence.question, 2000), notMentioned, sources);
  await ctx.progress.stage('writing', `Writing the report from ${input.sources.length} sources`);
  let written: { headings: string[]; sentences: WrittenSentence[] } | undefined;
  let problems: string[] = [];
  for (const attempt of [0, 1]) {
    const request: ModelRequest = {
      system: WRITER_SYSTEM,
      prompt: writerPrompt({ question: clip(evidence.question, 2000), notMentioned, sources: input.sources, problems }),
      maxOutputTokens: PIPELINE_LIMITS.writerMaxOutputTokens,
      responseSchema: writerSchema(input.passageIds),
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
        // A first answer cut off at the length limit is asked again, shorter; the second may not be.
        if (attempt === 0 && e instanceof ProviderFailure && e.kind === 'truncated') return 'cut_off' as const;
        throw e;
      });
    if (outcome === 'cut_off') {
      problems = [CUT_OFF_PROBLEM];
      continue;
    }
    const res = await must(Promise.resolve(outcome), step);
    const parsed = WriterOutput.safeParse(parseJson(res.text));
    const check = parsed.success
      ? checkSentences(parsed.data.sentences, sources.flatMap((s) => s.passages), sourceYears(sources), {
          question: evidence.question,
          titles: new Map(sources.map((s) => [s.id, s.title])),
        })
      : undefined;
    if (parsed.success && check?.ok && (attempt === 1 || !check.oneSourceConflicts.length)) {
      // On the last answer a one-source "disagreement" is dropped rather than failing the report.
      const drop = new Set(check.oneSourceConflicts.map((c) => c.sentenceIndex));
      written = { ...parsed.data, sentences: parsed.data.sentences.filter((_, i) => !drop.has(i)) };
      break;
    }
    problems = problemsOf(parsed.success, check);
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
          ...final,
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
  return {
    outcome: evidence.partial ? 'complete_partial' : 'complete',
    report,
    sources,
    sentences: final.sentences,
    headings: final.headings,
  };
}
