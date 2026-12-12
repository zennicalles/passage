import type { LoopRecord } from './harness.ts';
import {
  PipelineStop,
  ProviderFailure,
  SourceFamily,
  type ModelClient,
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
import { checkSentences, sourceYears, type CheckResult } from './check.ts';
import { DEFAULT_FAMILIES, FAMILY_SEARCH, FOLLOW_UP_SEARCH, searchOptions } from './families.ts';
import {
  GAP_SCHEMA,
  GAP_SYSTEM,
  PLANNER_SYSTEM,
  PLANNER_SYSTEM_STUDIES,
  PLANNER_SYSTEM_STUDY_TITLES,
  WRITER_SYSTEM,
  gapPrompt,
  plannerPrompt,
  plannerSchema,
  writerPrompt,
  writerSchema,
  type WriterSource,
} from './prompts.ts';
import { storedResponse } from './parse.ts';
import { buildReport, venue } from './render.ts';
import { selectSources, type Entity, type SelectOutput } from './select.ts';
import { normalise } from './text.ts';

// Output limits include thinking: on Claude Haiku 5.5 thinking counts inside max_tokens, and a call that hits the
// limit is billed and returns no answer (engine measured 421 thinking tokens on a small summary at effort low).
// Worst cases at Haiku's price: planner and follow-up check about $0.004 each, writer about $0.013.
export const PIPELINE_LIMITS: PipelineLimits = {
  plannerMaxOutputTokens: 8_000,
  plannerMaxInputChars: 12_000,
  writerMaxOutputTokens: 16_000,
  writerMaxInputChars: 90_000,
};
export const GAP_MAX_OUTPUT_TOKENS = 8_000;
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
  /** E12: the study this search is for, when the planner named it, and (E15) its expected paper title. */
  study?: { name: string; title?: string };
}

export interface Plan {
  items: { id: string; question: string; family: SourceFamily }[];
  searches: PlannedSearch[];
  entities: Entity[];
  /** True when the model's plan was unusable and code built a plain one from the question. */
  fallback: boolean;
  /** E12: the studies the planner expects, each searched by name. */
  studies?: { name: string; query: string; title?: string }[];
}

/** Experiment arms inside the fixed pipeline. Unset, research() runs as the product does. */
export interface ResearchOptions {
  /** E3: 'code' makes sure every default family the user allows gets a search; 'model' (default) leaves it to the plan. */
  families?: 'model' | 'code';
  /** E12: the planner names up to 5 expected studies; code sends each name to the registry and to PubMed. */
  namedStudies?: boolean;
  /** E15: with namedStudies, the planner also gives each study's expected paper title, and PubMed is searched by it. */
  studyTitles?: boolean;
}

export const MAX_NAMED_STUDIES = 5;

/** E12: the planner's expected studies, cleaned: a usable name, a query that holds it, no repeats. */
export function readStudies(text: string): { name: string; query: string; title?: string }[] {
  // Read on their own: names are still useful when the rest of the plan was not.
  const parsed = z
    .object({ expectedStudies: z.array(z.object({ name: z.string(), query: z.string(), title: z.string().optional() })) })
    .safeParse(parseJson(text));
  const out: { name: string; query: string; title?: string }[] = [];
  for (const st of parsed.success ? parsed.data.expectedStudies : []) {
    const name = clip(st.name, 80);
    if (normalise(name).length < 3 || out.some((o) => normalise(o.name) === normalise(name))) continue;
    const query = clip(st.query, MAX_QUERY_CHARS);
    // E15: a title is used only if it is long enough to be a title rather than a keyword or two.
    const title = clip(st.title?.trim() ?? '', MAX_QUERY_CHARS);
    out.push({ name, query: mentionedIn(query, name) ? query : `${name} trial`, ...(title.split(/\s+/).length >= 4 ? { title } : {}) });
    if (out.length >= MAX_NAMED_STUDIES) break;
  }
  return out;
}

/**
 * E3: every default family the user allows gets at least one search. A missing family takes the first query of the
 * most important sub-question; to stay inside the search limit, second queries of families with more than one go.
 */
export function fixFamilies(plan: Plan, allowed: SourceFamily[]): Plan {
  const fixed = DEFAULT_FAMILIES.filter((f) => allowed.includes(f));
  const first = plan.searches[0];
  if (!first) return plan;
  const searches = [...plan.searches];
  for (const family of fixed) {
    if (!searches.some((s) => s.family === family)) searches.push({ subQuestionId: first.subQuestionId, family, query: first.query });
  }
  while (searches.length > MAX_ROUND1_SEARCHES) {
    const count = (f: SourceFamily) => searches.filter((s) => s.family === f).length;
    let i = searches.length - 1;
    while (i >= 0 && count(searches[i]!.family) < 2) i--;
    if (i < 0) break;
    searches.splice(i, 1);
  }
  return { ...plan, searches };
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
  // Model-only kinds; a search never fails this way.
  truncated: 'The answer was cut off.',
  refused: 'The request was refused.',
};

export interface SearchSpec {
  key: string;
  round: 1 | 2;
  family: SourceFamily;
  query: string;
  options: ValyuSearchOptions;
  optional: boolean;
  subQuestionId?: string;
  trigger?: { name: string; namedIn: string[] };
}

export interface SearchRun {
  record: SearchRecord;
  response?: ValyuSearchResponse;
  failure?: ProviderFailure;
  skipped?: SkipReason;
}

export async function runSearch(ctx: PipelineContext, spec: SearchSpec): Promise<SearchRun> {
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
        const r = storedResponse(await ctx.valyu.search(spec.query, spec.options, signal));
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

export const key = (stage: string, round: number, index: number) => `${stage}-${round}-${String(index).padStart(2, '0')}`;

/** A step skipped for the cap or the step limit, with no way to go on, ends the task with that reason. */
function stopFor(reason: SkipReason, step: string): PipelineStop {
  return new PipelineStop(reason === 'step_limit' ? 'step_limit' : 'budget_exceeded', step);
}

/** The select step over some searches' results (no prior sources). */
export async function mustSelect(
  ctx: PipelineContext,
  input: { searchId: string; results: ValyuSearchResponse['results'] }[],
  entities: Entity[],
  step: string,
): Promise<SelectOutput> {
  return must(
    ctx.runStep({ key: step, kind: 'code', worstCaseUsd: 0, run: async () => ({ value: selectSources(input, { entities }), costUsd: 0 }) }),
    step,
  );
}

async function must<T>(p: Promise<StepOutcome<T>>, step: string): Promise<T> {
  const o = await p;
  if (o.status !== 'done') throw stopFor(o.reason, step);
  return o.value;
}

async function generate(ctx: PipelineContext, request: ModelRequest, signal: AbortSignal, model: ModelClient = ctx.model) {
  const r: ModelResponse = await model.generate(request, signal);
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

// ---------- the pipeline ----------

export interface RetrievalOutput {
  /** E10's loop arms: why the loop stopped and what each turn cost. */
  loop?: LoopRecord;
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
export async function research(ctx: PipelineContext, opts: ResearchOptions = {}): Promise<RetrievalOutput> {
  const allowed = allowedFamilies(ctx.options.sourceFamilies);
  const responses: Record<string, ValyuSearchResponse> = {};

  await ctx.progress.stage('planning', 'Planning the searches');
  const planRequest: ModelRequest = {
    system: opts.namedStudies ? (opts.studyTitles ? PLANNER_SYSTEM_STUDY_TITLES : PLANNER_SYSTEM_STUDIES) : PLANNER_SYSTEM,
    prompt: plannerPrompt(clip(ctx.question, 2000), allowed),
    maxOutputTokens: PIPELINE_LIMITS.plannerMaxOutputTokens,
    responseSchema: plannerSchema(allowed, opts.namedStudies, opts.namedStudies && opts.studyTitles),
  };
  const planned = await ctx.runStep({
    key: 'plan-1-00',
    kind: 'model',
    worstCaseUsd: ctx.model.worstCaseUsd(planRequest),
    run: (signal) => generate(ctx, planRequest, signal),
  });
  if (planned.status !== 'done') throw stopFor(planned.reason, 'plan-1-00');
  let plan = readPlan(planned.value.text, ctx.question, allowed);
  if (opts.families === 'code') plan = fixFamilies(plan, allowed);
  if (opts.namedStudies) {
    const studies = readStudies(planned.value.text);
    plan = { ...plan, studies };
    for (const st of studies) {
      for (const family of ['trials', 'papers'] as const) {
        if (!allowed.includes(family)) continue;
        const byTitle = opts.studyTitles && family === 'papers' && st.title;
        plan.searches.push({ subQuestionId: '', family, query: byTitle ? st.title! : st.query, study: { name: st.name, ...(byTitle ? { title: st.title } : {}) } });
      }
    }
  }
  await ctx.progress.plan(plan.items);
  // The worker counts searches no longer pending, and the page shows "N of M searches done": so M is round 1's
  // searches, raised when round 2 adds its own.
  await ctx.progress.totalSteps?.(plan.searches.length);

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
        ...(s.subQuestionId ? { subQuestionId: s.subQuestionId } : {}),
        options: searchOptions(FAMILY_SEARCH[s.family], ctx.options.dateRange),
        optional,
      });
    }),
  );
  throwIfAllFailed(round1);
  for (const r of round1) if (r.response) responses[r.record.id] = r.response;

  await ctx.progress.stage('selecting', 'Merging duplicate results and cutting passages');
  const selectInput = round1.filter((r) => r.response).map((r) => ({ searchId: r.record.id, results: r.response!.results }));
  const studyOf = Object.fromEntries(plan.searches.flatMap((s, i) => (s.study ? [[round1[i]!.record.id, s.study]] : [])));
  let selection = await must(
    ctx.runStep({
      key: 'select-1-00',
      kind: 'code',
      worstCaseUsd: 0,
      run: async () => ({ value: selectSources(selectInput, { entities: plan.entities, studyOf }), costUsd: 0 }),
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
    };
    const sourcesNow = selection.sources;
    // The check is optional: if it fails (an error, a cut-off or refused answer), round 2 is skipped and the report
    // is partial, as when the cap skips it. Anything but a provider failure is a fault and still stops the task.
    const gap = await ctx.runStep({
      key: 'gap-1-00',
      kind: 'model',
      worstCaseUsd: ctx.model.worstCaseUsd(gapRequest),
      optional: true,
      run: async (signal) => {
        const r = await ctx.model.generate(gapRequest, signal);
        return { value: { modelVersion: r.modelVersion, usage: r.usage, ...acceptNames(r.text, sourcesNow) }, costUsd: r.costUsd };
      },
    }).catch((e: unknown) => {
      if (e instanceof ProviderFailure) return { status: 'failed' as const, kind: e.kind };
      throw e;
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
    await ctx.progress.totalSteps?.(plan.searches.length + round2Specs.length);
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

/** Experiment arms (E10, E11). Unset, the task runs as the product does: the fixed pipeline and ctx.model writing. */
export interface PipelineArms {
  /** Gathers the evidence in place of research() (E10's loop arms). */
  retrieve?: (ctx: PipelineContext) => Promise<RetrievalOutput>;
  /** Writes in place of ctx.model (E11). */
  writer?: ModelClient;
}

/** The whole task: research, then write, check and render. */
export async function runPipeline(ctx: PipelineContext, arms: PipelineArms = {}): Promise<PipelineResult> {
  const r = await (arms.retrieve ?? research)(ctx);
  const writer = arms.writer ?? ctx.model;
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
    const check = parsed.success ? checkSentences(parsed.data.sentences, sources.flatMap((s) => s.passages), sourceYears(sources)) : undefined;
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
