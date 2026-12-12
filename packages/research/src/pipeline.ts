import {
  PipelineStop,
  ProviderFailure,
  SourceFamily,
  type ModelRequest,
  type ModelResponse,
  type PipelineContext,
  type PipelineLimits,
  type PipelineResult,
  type SearchRecord,
  type SkipReason,
  type Source,
  type StepOutcome,
  type ValyuSearchOptions,
  type ValyuSearchResponse,
  type WrittenSentence,
} from '@research-service/shared';
import { z } from 'zod';
import { checkSentences, type CheckResult } from './check.ts';
import { DEFAULT_FAMILIES, FAMILY_SEARCH, FOLLOW_UP_SEARCH, searchOptions } from './families.ts';
import {
  GAP_SCHEMA,
  GAP_SYSTEM,
  PLANNER_SYSTEM,
  WRITER_SYSTEM,
  gapPrompt,
  plannerPrompt,
  plannerSchema,
  writerPrompt,
  writerSchema,
  type WriterSource,
} from './prompts.ts';
import { buildReport, venue } from './render.ts';
import { selectSources, type Entity, type SelectOutput } from './select.ts';
import { normalise } from './text.ts';

export const PIPELINE_LIMITS: PipelineLimits = {
  plannerMaxOutputTokens: 2048,
  plannerMaxInputChars: 12_000,
  writerMaxOutputTokens: 8192,
  writerMaxInputChars: 90_000,
};
export const GAP_MAX_OUTPUT_TOKENS = 2048;
export const GAP_MAX_INPUT_CHARS = 70_000;
export const MAX_ROUND1_SEARCHES = 6;
export const MAX_FOLLOW_UPS = 3;
const MAX_QUERY_CHARS = 200;

// ---------- plan ----------

const PlannerOutput = z.object({
  subQuestions: z
    .array(
      z.object({
        question: z.string().trim().min(1),
        family: z.string(),
        queries: z.array(z.string()).min(1),
      }),
    )
    .min(1),
  entities: z.array(z.object({ name: z.string(), synonyms: z.array(z.string()).optional() })).optional(),
});

export interface PlannedSearch {
  subQuestionId: string;
  family: SourceFamily;
  query: string;
}

export interface Plan {
  items: { id: string; question: string; family: SourceFamily }[];
  searches: PlannedSearch[];
  entities: Entity[];
  /** True when the model's plan was unusable and code built a plain one from the question. */
  fallback: boolean;
}

const clip = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n).trim();
const mentionedIn = (text: string, term: string) => normalise(text).includes(normalise(term));

/** Families the task may search: the user's choice, else all (the planner routes to the on-request ones only when asked). */
export function allowedFamilies(chosen?: SourceFamily[]): SourceFamily[] {
  return chosen?.length ? [...new Set(chosen)] : [...SourceFamily.options];
}

/** A plan with no model: the question as the query, once per default family the user allows. */
export function fallbackPlan(question: string, allowed: SourceFamily[]): Plan {
  const defaults = DEFAULT_FAMILIES.filter((f) => allowed.includes(f));
  const families = (defaults.length ? defaults : allowed).slice(0, 3);
  const query = clip(question, MAX_QUERY_CHARS);
  return {
    items: families.map((family, i) => ({ id: `q${i + 1}`, question: query, family })),
    searches: families.map((family, i) => ({ subQuestionId: `q${i + 1}`, family, query })),
    entities: [],
    fallback: true,
  };
}

/**
 * Check the planner's JSON and turn it into searches: allowed families only, at most 5 sub-questions and 6 queries
 * (every sub-question's first query before any second one), and entities only if the user wrote them.
 */
export function readPlan(text: string, question: string, allowed: SourceFamily[]): Plan {
  const parsed = PlannerOutput.safeParse(parseJson(text));
  if (!parsed.success) return fallbackPlan(question, allowed);
  const subs = parsed.data.subQuestions
    .filter((s): s is typeof s & { family: SourceFamily } => (allowed as string[]).includes(s.family))
    .slice(0, 5)
    .map((s, i) => ({
      id: `q${i + 1}`,
      question: clip(s.question, 300),
      family: s.family,
      queries: [...new Set(s.queries.map((q) => clip(q, MAX_QUERY_CHARS)).filter(Boolean))].slice(0, 2),
    }))
    .filter((s) => s.queries.length);
  if (!subs.length) return fallbackPlan(question, allowed);
  const searches: PlannedSearch[] = [];
  for (const pass of [0, 1]) {
    for (const s of subs) {
      const q = s.queries[pass];
      if (q && searches.length < MAX_ROUND1_SEARCHES) searches.push({ subQuestionId: s.id, family: s.family, query: q });
    }
  }
  const entities = (parsed.data.entities ?? [])
    .map((e) => ({ name: clip(e.name, 80), synonyms: (e.synonyms ?? []).map((s) => clip(s, 80)).filter(Boolean).slice(0, 5) }))
    .filter((e) => e.name && mentionedIn(question, e.name))
    .slice(0, 5);
  return {
    items: subs.map(({ id, question: q, family }) => ({ id, question: q, family })),
    searches,
    entities,
    fallback: false,
  };
}

/** Model JSON, tolerating a ```json fence. Undefined when it does not parse. */
export function parseJson(text: string): unknown {
  const body = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

// ---------- searches ----------

/** failed: 0 results with source_unavailable; partial: results with it; empty: 0 results without it. */
export function searchStatus(r: ValyuSearchResponse): SearchRecord['status'] {
  const unavailable = r.warnings.some((w) => w.type === 'source_unavailable');
  if (r.results.length === 0) return unavailable ? 'failed' : 'empty';
  return unavailable ? 'partial' : 'done';
}

const FAILURE_WORDS: Record<ProviderFailure['kind'], string> = {
  rate_limited: 'The search service was busy and did not answer in time.',
  server: 'The search service had an error.',
  timeout: 'The search took too long and was stopped.',
  network: 'The connection to the search service failed.',
  rejected: 'The search service refused this search.',
  out_of_credit: 'The search service has no credit left.',
};

interface SearchSpec {
  key: string;
  round: 1 | 2;
  family: SourceFamily;
  query: string;
  options: ValyuSearchOptions;
  optional: boolean;
  subQuestionId?: string;
  trigger?: { name: string; namedIn: string[] };
}

interface SearchRun {
  record: SearchRecord;
  response?: ValyuSearchResponse;
  failure?: ProviderFailure;
  skipped?: SkipReason;
}

async function runSearch(ctx: PipelineContext, spec: SearchSpec): Promise<SearchRun> {
  const record: SearchRecord = {
    id: spec.key,
    round: spec.round,
    query: spec.query,
    family: spec.family,
    includedSources: spec.options.includedSources ?? [],
    status: 'pending',
  };
  if (spec.subQuestionId) record.subQuestionId = spec.subQuestionId;
  if (spec.trigger) record.trigger = spec.trigger;
  if (ctx.options.dateRange) record.dateRange = ctx.options.dateRange;
  await ctx.progress.search(record);

  let outcome: StepOutcome<ValyuSearchResponse>;
  try {
    outcome = await ctx.runStep({
      key: spec.key,
      kind: 'valyu',
      worstCaseUsd: ctx.valyu.worstCaseUsd(spec.options),
      optional: spec.optional,
      run: async (signal) => {
        const r = await ctx.valyu.search(spec.query, spec.options, signal);
        return { value: r, costUsd: r.costUsd };
      },
    });
  } catch (e) {
    if (!(e instanceof ProviderFailure) || e.kind === 'out_of_credit') throw e;
    const failed: SearchRecord = { ...record, status: 'failed', error: FAILURE_WORDS[e.kind] };
    await ctx.progress.search(failed);
    return { record: failed, failure: e };
  }
  if (outcome.status === 'skipped') {
    const skipped: SearchRecord = { ...record, status: 'skipped_budget' };
    await ctx.progress.search(skipped);
    return { record: skipped, skipped: outcome.reason };
  }
  const r = outcome.value;
  const done: SearchRecord = {
    ...record,
    status: searchStatus(r),
    resultCount: r.results.length,
    costUsd: r.costUsd,
    ms: Math.round(r.ms),
  };
  if (r.warnings.length) done.warnings = r.warnings.map(({ type, message }) => ({ type, message }));
  await ctx.progress.search(done);
  return { record: done, response: r };
}

/** Round 1 with nothing usable: every search failed. Rethrow a failure so the engine ends the task with its reason. */
function throwIfAllFailed(runs: SearchRun[]): void {
  if (!runs.length || runs.some((r) => r.record.status !== 'failed')) return;
  const failures = runs.map((r) => r.failure).filter((f): f is ProviderFailure => !!f);
  if (failures.length === runs.length) {
    throw failures.every((f) => f.kind === 'rejected') ? failures[0]! : (failures.find((f) => f.kind !== 'rejected') ?? failures[0]!);
  }
}

const key = (stage: string, round: number, index: number) => `${stage}-${round}-${String(index).padStart(2, '0')}`;

/** A step skipped for the cap or the step limit, with no way to go on, ends the task with that reason. */
function stopFor(reason: SkipReason, step: string): PipelineStop {
  return new PipelineStop(reason === 'step_limit' ? 'step_limit' : 'budget_exceeded', step);
}

async function must<T>(p: Promise<StepOutcome<T>>, step: string): Promise<T> {
  const o = await p;
  if (o.status !== 'done') throw stopFor(o.reason, step);
  return o.value;
}

async function generate(ctx: PipelineContext, request: ModelRequest, signal: AbortSignal) {
  const r: ModelResponse = await ctx.model.generate(request, signal);
  return { value: r, costUsd: r.costUsd };
}

// ---------- follow the named study ----------

export interface GapCheck {
  arm: PipelineContext['followUpArm'];
  proposed: { name: string; passageIds: string[]; query: string }[];
  accepted: { name: string; passageIds: string[]; query: string }[];
  rejected: { name: string; reason: 'not_in_passage' | 'already_held' | 'duplicate' | 'over_cap' | 'bad_name' }[];
}

const GapOutput = z.object({
  studies: z.array(z.object({ name: z.string(), passageIds: z.array(z.string()), query: z.string() })),
});

/**
 * Code decides which names the gap check may follow: the name must appear in a passage it cites, must not be a
 * study we already hold, and at most 3 are kept. The model never sees an expected list.
 */
export function acceptNames(text: string, sources: Source[]): Omit<GapCheck, 'arm'> {
  const parsed = GapOutput.safeParse(parseJson(text));
  const proposed = parsed.success ? parsed.data.studies.map((s) => ({ ...s, name: clip(s.name, 80) })) : [];
  const byId = new Map(sources.flatMap((s) => s.passages.map((p) => [p.id, p.text] as const)));
  // "Held" means we hold the study's registry record. A title is not enough: commentaries such as
  // "EMPEROR-Preserved: a promise fulfilled" carry the name while the results paper is still missing.
  const held = sources.flatMap((s) => (s.card.kind === 'trial' ? [`${s.title} ${s.card.acronym ?? ''}`] : []));
  const accepted: GapCheck['accepted'] = [];
  const rejected: GapCheck['rejected'] = [];
  for (const s of proposed) {
    const n = normalise(s.name);
    if (n.length < 3) rejected.push({ name: s.name, reason: 'bad_name' });
    else if (!s.passageIds.some((id) => mentionedIn(byId.get(id) ?? '', s.name))) rejected.push({ name: s.name, reason: 'not_in_passage' });
    else if (held.some((h) => normalise(h).includes(n))) rejected.push({ name: s.name, reason: 'already_held' });
    else if (accepted.some((a) => normalise(a.name) === n)) rejected.push({ name: s.name, reason: 'duplicate' });
    else if (accepted.length >= MAX_FOLLOW_UPS) rejected.push({ name: s.name, reason: 'over_cap' });
    else {
      const query = clip(s.query, MAX_QUERY_CHARS);
      accepted.push({
        name: s.name,
        passageIds: s.passageIds.filter((id) => mentionedIn(byId.get(id) ?? '', s.name)),
        query: mentionedIn(query, s.name) ? query : `${s.name} trial results`,
      });
    }
  }
  return { proposed, accepted, rejected };
}

/** The gap check's input: titles held and passages, cut to the input limit (each source's first passages first). */
function gapInput(question: string, sources: Source[]): string {
  const passages = byPriority(sources).map((p) => ({ id: p.id, text: p.text }));
  let kept = passages;
  let prompt = gapPrompt({ question, held: sources.map((s) => s.title), passages: kept });
  while (prompt.length > GAP_MAX_INPUT_CHARS && kept.length > 1) {
    kept = kept.slice(0, Math.floor(kept.length * 0.9));
    prompt = gapPrompt({ question, held: sources.map((s) => s.title), passages: kept });
  }
  return prompt;
}

/** Passages in the order to keep them when input must be cut: every source's first passage, then every second, ... */
function byPriority(sources: Source[]) {
  return sources
    .flatMap((s, si) => s.passages.map((p) => ({ ...p, si })))
    .sort((a, b) => a.order - b.order || a.si - b.si);
}

// ---------- write ----------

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

/** The writer's sources, cut to the input limit by dropping later passages first. Also returns the ids offered. */
export function writerInput(
  question: string,
  notMentioned: string[],
  sources: Source[],
): { sources: WriterSource[]; passageIds: string[] } {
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
        const y = s.card.kind === 'web' ? undefined : /^(\d{4})/.exec(s.publicationDate ?? '')?.[1];
        if (y) ws.year = y;
        return ws;
      })
      .filter((s) => s.passages.length);
  const ordered = byPriority(sources).map((p) => p.id);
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
  return (check?.issues ?? []).map((i) =>
    i.kind === 'no_citation'
      ? `Sentence ${i.sentenceIndex} cites no passage.`
      : `Sentence ${i.sentenceIndex} cites ${i.passageId}, which is not one of the passages given.`,
  );
}

// ---------- the pipeline ----------

export interface RetrievalOutput {
  plan: Plan;
  searches: SearchRecord[];
  /** Valyu's responses by step key, as returned (for the evals: request, tx id, cost, warnings, raw results). */
  responses: Record<string, ValyuSearchResponse>;
  selection: SelectOutput;
  gapCheck?: GapCheck;
  /** True when a search or step was skipped for budget, so the report must say it is partial. */
  skipped: boolean;
}

/** Plan, search, select and the follow-up round: everything before writing. The evals run this alone. */
export async function research(ctx: PipelineContext): Promise<RetrievalOutput> {
  const allowed = allowedFamilies(ctx.options.sourceFamilies);
  const responses: Record<string, ValyuSearchResponse> = {};

  await ctx.progress.stage('planning', 'Planning the searches');
  const planRequest: ModelRequest = {
    system: PLANNER_SYSTEM,
    prompt: plannerPrompt(clip(ctx.question, 2000), allowed),
    maxOutputTokens: PIPELINE_LIMITS.plannerMaxOutputTokens,
    responseSchema: plannerSchema(allowed),
    temperature: 0,
  };
  const planned = await ctx.runStep({
    key: 'plan-1-00',
    kind: 'model',
    worstCaseUsd: ctx.model.worstCaseUsd(planRequest),
    run: (signal) => generate(ctx, planRequest, signal),
  });
  if (planned.status !== 'done') throw stopFor(planned.reason, 'plan-1-00');
  const plan = readPlan(planned.value.text, ctx.question, allowed);
  await ctx.progress.plan(plan.items);

  // Round 1: the first search of each family is required; the rest may be skipped near the cap.
  await ctx.progress.stage('searching', `Running ${plan.searches.length} searches`);
  const seenFamily = new Set<SourceFamily>();
  const round1 = await Promise.all(
    plan.searches.map((s, i) => {
      const optional = seenFamily.has(s.family);
      seenFamily.add(s.family);
      return runSearch(ctx, {
        key: key('search', 1, i),
        round: 1,
        family: s.family,
        query: s.query,
        subQuestionId: s.subQuestionId,
        options: searchOptions(FAMILY_SEARCH[s.family], ctx.options.dateRange),
        optional,
      });
    }),
  );
  throwIfAllFailed(round1);
  for (const r of round1) if (r.response) responses[r.record.id] = r.response;

  await ctx.progress.stage('selecting', 'Merging duplicate results and cutting passages');
  const selectInput = round1.filter((r) => r.response).map((r) => ({ searchId: r.record.id, results: r.response!.results }));
  let selection = await must(
    ctx.runStep({
      key: 'select-1-00',
      kind: 'code',
      worstCaseUsd: 0,
      run: async () => ({ value: selectSources(selectInput, { entities: plan.entities }), costUsd: 0 }),
    }),
    'select-1-00',
  );
  if (!selection.sources.length) {
    // Nothing held: a search skipped for the step limit or the cap is the reason, else every search was empty.
    const skip = round1.find((r) => r.skipped)?.skipped;
    throw skip ? stopFor(skip, 'select-1-00') : new PipelineStop('no_sources', 'select-1-00');
  }

  // Round 2: follow the named study (arm 'on'), or the same number of plain searches (arm 'control').
  let gapCheck: GapCheck | undefined;
  const round2Specs: SearchSpec[] = [];
  if (ctx.followUpArm === 'on' && !ctx.wrapUpReached()) {
    const gapRequest: ModelRequest = {
      system: GAP_SYSTEM,
      prompt: gapInput(ctx.question, selection.sources),
      maxOutputTokens: GAP_MAX_OUTPUT_TOKENS,
      responseSchema: GAP_SCHEMA,
      temperature: 0,
    };
    const sourcesNow = selection.sources;
    const gap = await ctx.runStep({
      key: 'gap-1-00',
      kind: 'model',
      worstCaseUsd: ctx.model.worstCaseUsd(gapRequest),
      optional: true,
      run: async (signal) => {
        const r = await ctx.model.generate(gapRequest, signal);
        return { value: { modelVersion: r.modelVersion, usage: r.usage, ...acceptNames(r.text, sourcesNow) }, costUsd: r.costUsd };
      },
    });
    if (gap.status === 'done') {
      gapCheck = { arm: 'on', proposed: gap.value.proposed, accepted: gap.value.accepted, rejected: gap.value.rejected };
      gap.value.accepted.forEach((a, i) =>
        round2Specs.push({
          key: key('search', 2, i),
          round: 2,
          family: 'web',
          query: a.query,
          trigger: { name: a.name, namedIn: a.passageIds },
          options: searchOptions(FOLLOW_UP_SEARCH, ctx.options.dateRange),
          optional: true,
        }),
      );
    }
  } else if (ctx.followUpArm === 'control' && !ctx.wrapUpReached()) {
    gapCheck = { arm: 'control', proposed: [], accepted: [], rejected: [] };
    plan.items.slice(0, MAX_FOLLOW_UPS).forEach((item, i) =>
      round2Specs.push({
        key: key('search', 2, i),
        round: 2,
        family: 'web',
        query: clip(item.question, MAX_QUERY_CHARS),
        subQuestionId: item.id,
        options: searchOptions(FOLLOW_UP_SEARCH, ctx.options.dateRange),
        optional: true,
      }),
    );
  }

  const round2: SearchRun[] = [];
  if (round2Specs.length) {
    await ctx.progress.stage(
      'searching',
      ctx.followUpArm === 'on'
        ? `Following up ${round2Specs.length} ${round2Specs.length === 1 ? 'study' : 'studies'} named in the sources`
        : `Running ${round2Specs.length} more searches`,
    );
    round2.push(...(await Promise.all(round2Specs.map((s) => runSearch(ctx, s)))));
    for (const r of round2) if (r.response) responses[r.record.id] = r.response;
    const input2 = round2.filter((r) => r.response).map((r) => ({ searchId: r.record.id, results: r.response!.results }));
    if (input2.length) {
      const prior = selection;
      const next = await must(
        ctx.runStep({
          key: 'select-2-00',
          kind: 'code',
          worstCaseUsd: 0,
          run: async () => ({ value: selectSources(input2, { prior: prior.sources, entities: plan.entities }), costUsd: 0 }),
        }),
        'select-2-00',
      );
      // An entity counts as mentioned if either round found it.
      next.entities = next.entities.map((e) => ({
        ...e,
        mentioned: e.mentioned || prior.entities.some((p) => p.name === e.name && p.mentioned),
      }));
      next.dropped = [...prior.dropped, ...next.dropped];
      selection = next;
    }
  }

  const searches = [...round1, ...round2].map((r) => r.record);
  // Passages are held here, so any skip (wrap-up at 80%, the cap, the step limit) means a partial report.
  const skipped = searches.some((s) => s.status === 'skipped_budget') || (ctx.followUpArm !== 'off' && !gapCheck);
  const out: RetrievalOutput = { plan, searches, responses, selection, skipped };
  if (gapCheck) out.gapCheck = gapCheck;
  return out;
}

/** The whole task: research, then write, check and render. */
export async function runPipeline(ctx: PipelineContext): Promise<PipelineResult> {
  const r = await research(ctx);
  const sources = r.selection.sources;
  const notMentioned = r.selection.entities.filter((e) => !e.mentioned).map((e) => e.name);
  const input = writerInput(clip(ctx.question, 2000), notMentioned, sources);

  await ctx.progress.stage('writing', `Writing the report from ${input.sources.length} sources`);
  let written: { headings: string[]; sentences: WrittenSentence[] } | undefined;
  let problems: string[] = [];
  for (const attempt of [0, 1]) {
    const request: ModelRequest = {
      system: WRITER_SYSTEM,
      prompt: writerPrompt({ question: clip(ctx.question, 2000), notMentioned, sources: input.sources, problems }),
      maxOutputTokens: PIPELINE_LIMITS.writerMaxOutputTokens,
      responseSchema: writerSchema(input.passageIds),
      temperature: 0.2,
    };
    const step = key('write', 1, attempt);
    const res = await must(
      ctx.runStep({
        key: step,
        kind: 'model',
        worstCaseUsd: ctx.model.worstCaseUsd(request),
        fromWriterReserve: true,
        run: (signal) => generate(ctx, request, signal),
      }),
      step,
    );
    const parsed = WriterOutput.safeParse(parseJson(res.text));
    const check = parsed.success ? checkSentences(parsed.data.sentences, sources.flatMap((s) => s.passages)) : undefined;
    if (parsed.success && check?.ok) {
      written = parsed.data;
      break;
    }
    problems = problemsOf(parsed.success, check);
  }
  if (!written) throw new PipelineStop('invalid_output', 'check-1-00');

  await ctx.progress.stage('checking', 'Checking every citation and number');
  const final = written;
  const note = r.skipped
    ? 'This report is partial: the task neared its spending cap, so some searches were skipped and the report was written from the sources already found.'
    : undefined;
  const { report } = await must(
    ctx.runStep({
      key: 'check-1-00',
      kind: 'code',
      worstCaseUsd: 0,
      run: async () => ({ value: buildReport({ ...final, sources, ...(note ? { note } : {}) }), costUsd: 0 }),
    }),
    'check-1-00',
  );
  return {
    outcome: r.skipped ? 'complete_partial' : 'complete',
    report,
    sources,
    sentences: final.sentences,
    headings: final.headings,
  };
}
