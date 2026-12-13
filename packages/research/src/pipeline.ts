import type { LoopRecord } from './harness.ts';
import {
  PipelineStop,
  ProviderFailure,
  SourceFamily,
  type ModelClient,
  type ModelRequest,
  type PipelineContext,
  type PipelineResult,
  type QuestionKind,
  type NamedStudy,
  type SearchRecord,
  type SkipReason,
  type Source,
  type StepOutcome,
  type ValyuSearchOptions,
  type ValyuSearchResponse,
} from '@research-service/shared';
import { z } from 'zod';
import { defaultFamilies, FAMILY_SEARCH, FOLLOW_UP_SEARCH, searchOptions, type QuestionKindName } from './families.ts';
import {
  GAP_SCHEMA,
  GAP_SYSTEM,
  KIND_SCHEMA,
  KIND_SYSTEM,
  PLANNER_SYSTEM,
  PLANNER_SYSTEM_STUDIES,
  TITLE_SCHEMA,
  TITLE_SYSTEM,
  gapPrompt,
  kindPrompt,
  plannerPrompt,
  plannerSchema,
  titlePrompt,
} from './prompts.ts';
import { storedResponse } from './parse.ts';
import { arxivIdIn, closeTitle, isRecordOf, isTheStudy, selectSources, titledAsItsReport, titleNames, type Entity, type SelectOutput } from './select.ts';
import { PIPELINE_LIMITS, byPriority, generate, key, must, parseJson, stopFor } from './steps.ts';
import { normalise } from './text.ts';
import { writeReport } from './write.ts';

export { PIPELINE_LIMITS, key, parseJson } from './steps.ts';
export { CUT_OFF_PROBLEM, isBlog, writerInput, writeReport, type Evidence } from './write.ts';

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
  /**
   * The study this search is for, when the planner named it, and its expected paper title. `only`
   * keeps only a result that is the study itself, by its title or the arXiv id its name gives.
   */
  study?: { name: string; title?: string; only?: true };
}

export interface Plan {
  items: { id: string; question: string; family: SourceFamily }[];
  searches: PlannedSearch[];
  entities: Entity[];
  /** True when the model's plan was unusable and code built a plain one from the question. */
  fallback: boolean;
  /** The studies the planner expects, each searched by name. */
  studies?: { name: string; query: string; title?: string }[];
}

/**
 * Named-study search, the one improvement measured against the base design, is one switch: ctx.followUpArm.
 * - 'on': the planner names up to 5 studies it expects, and each name is searched in the registry and PubMed in
 *   round 1 (origin 'plan'); then the follow-up step names up to 3 studies the first round's passages cite, and
 *   each is searched in round 2 (origin 'follow_up').
 * - 'off': neither. Code-fixed families stay on: they are the base design.
 * - 'control': the same planner call and the same number of extra searches in the same families, with ordinary
 *   queries (the question and its sub-questions) in place of the names; round 2 runs up to 3 sub-question searches.
 * The options below override it for experiment arms only; unset, research() runs as the product does.
 */
export interface ResearchOptions {
  /** 'code' (default) makes sure every default family the user allows gets a search; 'model' leaves it to the plan. */
  families?: 'model' | 'code';
  /** The plan origin on its own: unset, it follows ctx.followUpArm (on unless the arm is 'off'). */
  namedStudies?: boolean;
  /**
   * With namedStudies, one small call after the planner gives each study's paper title, and PubMed is also
   * searched by it (the name searches stay). Unset, on with namedStudies.
   */
  titleSearch?: boolean;
  /**
   * With namedStudies, when the plan already searches preprints, each study with a title (or an arXiv id as its
   * name) is also searched there, keeping only the study itself. Unset, on with namedStudies.
   */
  preprintSearch?: boolean;
}

export const MAX_NAMED_STUDIES = 5;
export const TITLE_MAX_OUTPUT_TOKENS = 4_000;

/** The title call's answer, kept for names that were asked about and titles of at least 4 words. */
export function readTitles(text: string, names: string[]): Map<string, string> {
  const parsed = z.object({ titles: z.array(z.object({ name: z.string(), title: z.string() })) }).safeParse(parseJson(text));
  const out = new Map<string, string>();
  for (const t of parsed.success ? parsed.data.titles : []) {
    const name = names.find((n) => normalise(n) === normalise(t.name));
    const title = clip(t.title, MAX_QUERY_CHARS);
    if (name && !out.has(name) && title.split(/\s+/).length >= 4) out.set(name, title);
  }
  return out;
}

/** The title call is optional: if it fails or is skipped, the names are still searched, just not by title. */
async function askTitles(ctx: PipelineContext, names: string[]): Promise<Map<string, string>> {
  const request: ModelRequest = {
    system: TITLE_SYSTEM,
    prompt: titlePrompt(clip(ctx.question, 2000), names),
    maxOutputTokens: TITLE_MAX_OUTPUT_TOKENS,
    responseSchema: TITLE_SCHEMA,
  };
  const out = await ctx
    .runStep({ key: 'titles-1-00', kind: 'model', worstCaseUsd: ctx.model.worstCaseUsd(request), optional: true, run: (signal) => generate(ctx, request, signal) })
    .catch((e: unknown) => {
      if (e instanceof ProviderFailure) return undefined;
      throw e;
    });
  return out?.status === 'done' ? readTitles(out.value.text, names) : new Map();
}

/** The planner's expected studies, cleaned: a usable name, a query that holds it, no repeats. */
export function readStudies(text: string, kind: QuestionKindName = 'clinical'): { name: string; query: string; title?: string }[] {
  // Read on their own: names are still useful when the rest of the plan was not.
  const parsed = z
    .object({ expectedStudies: z.array(z.object({ name: z.string(), query: z.string() })) })
    .safeParse(parseJson(text));
  const out: { name: string; query: string; title?: string }[] = [];
  for (const st of parsed.success ? parsed.data.expectedStudies : []) {
    const name = clip(st.name, 80);
    if (normalise(name).length < 3 || out.some((o) => normalise(o.name) === normalise(name))) continue;
    const query = clip(st.query, MAX_QUERY_CHARS);
    // Outside medicine a study is not a trial: its bare name, never "<name> trial".
    out.push({ name, query: mentionedIn(query, name) ? query : kind === 'clinical' ? `${name} trial` : name });
    if (out.length >= MAX_NAMED_STUDIES) break;
  }
  return out;
}

/**
 * Every default family the user allows gets at least one search. A missing family takes the first query of the
 * most important sub-question; to stay inside the search limit, second queries of families with more than one go.
 */
export function fixFamilies(plan: Plan, allowed: SourceFamily[], kind: QuestionKindName = 'clinical'): Plan {
  const fixed = defaultFamilies(kind).filter((f) => allowed.includes(f));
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
export function fallbackPlan(question: string, allowed: SourceFamily[], kind: QuestionKindName = 'clinical'): Plan {
  const defaults = defaultFamilies(kind).filter((f) => allowed.includes(f));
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
export function readPlan(text: string, question: string, allowed: SourceFamily[], kind: QuestionKindName = 'clinical'): Plan {
  const parsed = PlannerOutput.safeParse(parseJson(text));
  if (!parsed.success) return fallbackPlan(question, allowed, kind);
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
  if (!subs.length) return fallbackPlan(question, allowed, kind);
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

/** Round 1 with nothing usable: every search failed. Rethrow a failure so the worker ends the task with its reason. */
function throwIfAllFailed(runs: SearchRun[]): void {
  if (!runs.length || runs.some((r) => r.record.status !== 'failed')) return;
  const failures = runs.map((r) => r.failure).filter((f): f is ProviderFailure => !!f);
  if (failures.length === runs.length) {
    throw failures.every((f) => f.kind === 'rejected') ? failures[0]! : (failures.find((f) => f.kind !== 'rejected') ?? failures[0]!);
  }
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
export function acceptNames(text: string, sources: Source[], kind: QuestionKindName = 'clinical'): Omit<GapCheck, 'arm'> {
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
        query: mentionedIn(query, s.name) ? query : kind === 'clinical' ? `${s.name} trial results` : s.name,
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

// ---------- the pipeline ----------

export interface RetrievalOutput {
  /** How the question was read (clinical or not) and so which families code forced. */
  questionKind: QuestionKind;
  /** The agent-loop arms (an experiment): why the loop stopped and what each turn cost. */
  loop?: LoopRecord;
  plan: Plan;
  searches: SearchRecord[];
  /** Valyu's responses by step key, as returned (for the evals: request, tx id, cost, warnings, raw results). */
  responses: Record<string, ValyuSearchResponse>;
  selection: SelectOutput;
  gapCheck?: GapCheck;
  /** True when a search or step was skipped for budget, so the report must say it is partial. */
  skipped: boolean;
  /** Every study the task set out to find and what became of it (the writer sets found_cited). */
  namedStudies: NamedStudy[];
  /** When retrieval ended: the report's as-of line says when the search was made. */
  searchedAt: string;
  /**
   * Nothing found: every round-1 search ran (none failed or skipped) and selection kept nothing usable. The task ends
   * no_evidence with a report written by code; no writer call, no round 2.
   */
  noEvidence?: true;
}

export const MAX_NAMED_STUDY_TRAIL = 8;
/** The related sources listed on one named study (the schema's limit). */
export const MAX_RELATED_SOURCES = 10;

/**
 * The named-study trail: the planner's names (origin 'plan') then the follow-up step's (origin 'follow_up'), each with its
 * searches and every held source that is the study's own (ownSources). found_cited is the writer's to set: a study is
 * cited when the report cites any of its own sources, so the status follows the study, not one matched source.
 */
export function namedStudyTrail(input: {
  studies: { name: string; title?: string; searchIds: string[] }[];
  gapCheck?: GapCheck;
  searches: SearchRecord[];
  sources: Source[];
}): NamedStudy[] {
  const byId = new Map(input.searches.map((s) => [s.id, s]));
  const entry = (name: string, origin: NamedStudy['origin'], searchIds: string[], namedIn: string[], title?: string): NamedStudy => {
    const ran = searchIds.filter((id) => byId.get(id)?.status !== 'skipped_budget');
    const base = { name, origin, ...(title ? { title } : {}), namedIn, searchIds };
    if (!ran.length) return { ...base, status: 'not_searched', sourceIds: [], reason: 'over_cap' };
    const sourceIds = ownSources(input.sources, name, title, ran).map((s) => s.id);
    // A source its own search returned whose title names it, but which is not its report (a review, an
    // editorial, the trial's secondary paper) is related: held like any source, listed, never the study's own.
    const relatedSourceIds = input.sources
      .filter((s) => !sourceIds.includes(s.id) && titleNames(s.title, name) && s.foundBy.some((id) => ran.includes(id)))
      .map((s) => s.id)
      .slice(0, MAX_RELATED_SOURCES);
    return { ...base, status: sourceIds.length ? 'found_not_cited' : 'not_found', sourceIds, ...(relatedSourceIds.length ? { relatedSourceIds } : {}) };
  };
  const out = input.studies.map((st) => entry(st.name, 'plan', st.searchIds, [], st.title));
  const gap = input.gapCheck;
  if (gap?.arm === 'on') {
    for (const a of gap.accepted) {
      const ids = input.searches.filter((s) => s.round === 2 && s.trigger?.name === a.name).map((s) => s.id);
      // A study the plan already named is one entry: the follow-up's searches and passages join the plan's.
      const i = out.findIndex((o) => o.origin === 'plan' && normalise(o.name) === normalise(a.name));
      if (i < 0) out.push(entry(a.name, 'follow_up', ids, a.passageIds));
      else {
        const plan = input.studies.find((st) => normalise(st.name) === normalise(a.name))!;
        out[i] = { ...entry(plan.name, 'plan', [...plan.searchIds, ...ids], a.passageIds, plan.title) };
      }
    }
    for (const r of gap.rejected) {
      const namedIn = gap.proposed.find((p) => p.name === r.name)?.passageIds ?? [];
      out.push({ name: r.name, origin: 'follow_up', namedIn, status: 'not_searched', searchIds: [], sourceIds: [], reason: r.reason });
    }
  }
  return mergeSamePaper(out, input.sources).slice(0, MAX_NAMED_STUDY_TRAIL);
}

/**
 * Names whose sources are the same paper become one entry (the first, plan before follow-up): two entries are one
 * when a source of each is that study's registry record or has its title (90% of the words both ways; a follow-up
 * name is often a paper's title). Sharing only a source that mentions both names (a pooled analysis) keeps them apart.
 */
function mergeSamePaper(entries: NamedStudy[], sources: Source[]): NamedStudy[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const strong = (n: NamedStudy) =>
    n.sourceIds.filter((id) => {
      const s = byId.get(id);
      return Boolean(s && (isRecordOf(s.card, n.name) || closeTitle(s.title, n.title ?? n.name)));
    });
  const out: NamedStudy[] = [];
  for (const n of entries) {
    const ids = strong(n);
    const i = ids.length ? out.findIndex((o) => strong(o).some((id) => ids.includes(id))) : -1;
    if (i < 0) {
      out.push(n);
      continue;
    }
    const o = out[i]!;
    const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];
    const sourceIds = union(o.sourceIds, n.sourceIds);
    const related = union(o.relatedSourceIds ?? [], n.relatedSourceIds ?? []).filter((id) => !sourceIds.includes(id)).slice(0, MAX_RELATED_SOURCES);
    const { relatedSourceIds: _drop, ...rest } = o;
    out[i] = { ...rest, namedIn: union(o.namedIn, n.namedIn), searchIds: union(o.searchIds, n.searchIds), sourceIds, ...(related.length ? { relatedSourceIds: related } : {}) };
  }
  return out;
}

/**
 * The held sources that are a named study's own: its registry record (NCT id or acronym, or a registry record a
 * search for the study returned whose title names it), a paper whose title is the study's expected title, or the name
 * itself when the name is a paper's title (90% of the words both ways, so a sibling trial's paper does not count), a
 * source linked by its registration number to one of the study's NCT ids, or one carrying the arXiv id its name
 * gives, or one titled as its report ("... (NAME): a randomised trial"). A paper or page whose title only names the
 * study is not its own: it may be a review, an editorial or another study's report. The NCT ids come from the name
 * itself, from its registry records, and from the one registration stated by a source whose title names the study.
 */
export function ownSources(sources: Source[], name: string, title: string | undefined, searchIds: string[]): Source[] {
  const ncts = new Set<string>();
  if (/^NCT\d{8}$/i.test(name.trim())) ncts.add(name.trim().toUpperCase());
  for (const s of sources) {
    if (s.card.kind === 'trial' && isRecordOf(s.card, name)) ncts.add(s.card.nctId.toUpperCase());
    else if (s.trialNctId && titleNames(s.title, name)) ncts.add(s.trialNctId);
  }
  return sources.filter(
    (s) =>
      isRecordOf(s.card, name) ||
      closeTitle(s.title, title ?? name) || // a follow-up name is often the paper's own title
      Boolean(arxivIdIn(name) && isTheStudy(s.title, s.url, { name })) ||
      Boolean(s.trialNctId && ncts.has(s.trialNctId)) ||
      // A title that only names the study counts for a registry record alone: a paper or page whose title names it may
      // be a review, an editorial or another study's report ("Lessons from LEADER", "Emulation of the EMPEROR trial").
      titledAsItsReport(s.title, name) ||
      (s.card.kind === 'trial' && titleNames(s.title, name) && s.foundBy.some((id) => searchIds.includes(id))),
  );
}

/**
 * The control arm's stand-in for a study name: the question, then each sub-question, in turn per family, skipping
 * any the plan already searches in that family. Ordinary queries, so the arm spends the same searches without names.
 */
function ordinaryQueries(question: string, plan: Plan): (family: SourceFamily) => string {
  const pool = [question, ...plan.items.map((i) => i.question)].map((q) => clip(q, MAX_QUERY_CHARS)).filter(Boolean);
  let n = 0;
  return (family) => {
    // plan.searches grows as each stand-in is added, so a query is used once per family until the pool runs out.
    const taken = new Set(plan.searches.filter((s) => s.family === family).map((s) => normalise(s.query)));
    return pool.find((q) => !taken.has(normalise(q))) ?? pool[n++ % pool.length]!;
  };
}

/** The question-kind call's output limit: one word of JSON, with room for the model's thinking. */
export const KIND_MAX_OUTPUT_TOKENS = 2_000;
const KIND_STEP = 'domain-1-00';
const FALLBACK_KIND: QuestionKind = { kind: 'clinical', by: 'fallback' };

export function kindRequest(question: string): ModelRequest {
  return { system: KIND_SYSTEM, prompt: kindPrompt(clip(question, 2000)), maxOutputTokens: KIND_MAX_OUTPUT_TOKENS, responseSchema: KIND_SCHEMA };
}

/** The model's answer, or undefined when it is not one of the two kinds. */
export function readKind(text: string): QuestionKindName | undefined {
  const parsed = z.object({ kind: z.enum(['clinical', 'non_clinical']) }).safeParse(parseJson(text));
  return parsed.success ? parsed.data.kind : undefined;
}

/**
 * Whether to ask: a done kind step is always replayed; otherwise ask only when no plan step was ever recorded. A task
 * that recorded its plan before this step existed keeps today's path, so its saved search keys keep their queries.
 */
async function mayAskKind(ctx: PipelineContext): Promise<boolean> {
  // No stepState (an in-process run) means an empty ledger.
  const state = (key: string) => (ctx.stepState ? ctx.stepState(key) : Promise.resolve(undefined));
  const [kindState, planState] = await Promise.all([state(KIND_STEP), state('plan-1-00')]);
  return kindState === 'done' || planState === undefined;
}

/** The kind step: optional, outside the call limit; any failure, refusal, skip or odd answer reads as clinical. */
async function readQuestionKind(ctx: PipelineContext): Promise<QuestionKind> {
  const request = kindRequest(ctx.question);
  const out = await ctx
    .runStep({ key: KIND_STEP, kind: 'model', worstCaseUsd: ctx.model.worstCaseUsd(request), optional: true, countsTowardStepLimit: false, run: (signal) => generate(ctx, request, signal) })
    .catch((e: unknown) => {
      // Any failure of this optional step reads as clinical; only a stop of the whole task goes on up.
      if (e instanceof PipelineStop || ctx.signal.aborted) throw e;
      return undefined;
    });
  const kind = out?.status === 'done' ? readKind(out.value.text) : undefined;
  return kind ? { kind, by: 'model' } : FALLBACK_KIND;
}

/** The kind of one question text, outside a task (the experiment scripts): a failure reads as clinical. */
export async function classifyText(model: ModelClient, question: string, signal: AbortSignal): Promise<QuestionKind & { costUsd: number }> {
  try {
    const r = await model.generate(kindRequest(question), signal);
    const kind = readKind(r.text);
    return { ...(kind ? { kind, by: 'model' as const } : FALLBACK_KIND), costUsd: r.costUsd };
  } catch (e) {
    if (e instanceof ProviderFailure) return { ...FALLBACK_KIND, costUsd: e.costUsd ?? 0 };
    throw e;
  }
}

/** Plan, search, select and the follow-up round: everything before writing. The evals run this alone. */
export async function research(ctx: PipelineContext, opts: ResearchOptions = {}): Promise<RetrievalOutput> {
  const allowed = allowedFamilies(ctx.options.sourceFamilies);
  const responses: Record<string, ValyuSearchResponse> = {};
  const named = opts.namedStudies ?? ctx.followUpArm !== 'off';
  opts = { ...opts, families: opts.families ?? 'code', namedStudies: named, titleSearch: opts.titleSearch ?? named, preprintSearch: opts.preprintSearch ?? named };

  await ctx.progress.stage('planning', 'Planning the searches');
  const planRequest: ModelRequest = {
    system: opts.namedStudies ? PLANNER_SYSTEM_STUDIES : PLANNER_SYSTEM,
    prompt: plannerPrompt(clip(ctx.question, 2000), allowed),
    maxOutputTokens: PIPELINE_LIMITS.plannerMaxOutputTokens,
    responseSchema: plannerSchema(allowed, opts.namedStudies),
  };
  // The question's kind is read beside the planner, whose prompt it never touches. Decided before either step starts:
  // a task that recorded its plan before this step existed keeps today's path (`experiments/INDEX.md`, "the question
  // read as clinical or not").
  const askKind = await mayAskKind(ctx);
  const [questionKind, planned] = await Promise.all([
    askKind ? readQuestionKind(ctx) : Promise.resolve(FALLBACK_KIND),
    ctx.runStep({
      key: 'plan-1-00',
      kind: 'model',
      worstCaseUsd: ctx.model.worstCaseUsd(planRequest),
      run: (signal) => generate(ctx, planRequest, signal),
    }),
  ]);
  await ctx.progress.questionKind?.(questionKind);
  if (planned.status !== 'done') throw stopFor(planned.reason, 'plan-1-00');
  const kind = questionKind.kind;
  // Outside medicine the trial registry is never searched, unless the user chose it.
  const searchable = kind === 'non_clinical' && !ctx.options.sourceFamilies?.length ? allowed.filter((f) => f !== 'trials') : allowed;
  let plan = readPlan(planned.value.text, ctx.question, searchable, kind);
  if (opts.families === 'code') plan = fixFamilies(plan, searchable, kind);
  if (opts.namedStudies) {
    let studies = readStudies(planned.value.text, kind);
    const ordinary = ctx.followUpArm === 'control' ? ordinaryQueries(ctx.question, plan) : undefined;
    // The control arm asks for titles too, so both arms make the same calls and the same number of searches.
    const titleSearch = opts.titleSearch && studies.length > 0 && searchable.includes('papers');
    if (titleSearch) {
      const titles = await askTitles(ctx, studies.map((s) => s.name));
      studies = studies.map((s) => (titles.has(s.name) ? { ...s, title: titles.get(s.name)! } : s));
    }
    if (!ordinary && studies.length) plan = { ...plan, studies };
    // Decided before any named search is added: the planner itself routed part of the question to preprints.
    const preprintSearch = opts.preprintSearch && searchable.includes('preprints') && plan.searches.some((s) => s.family === 'preprints');
    for (const st of studies) {
      for (const family of ['trials', 'papers'] as const) {
        if (!searchable.includes(family)) continue;
        if (ordinary) {
          plan.searches.push({ subQuestionId: '', family, query: ordinary(family) });
          continue;
        }
        plan.searches.push({ subQuestionId: '', family, query: st.query, study: { name: st.name } });
      }
      if (titleSearch && st.title) {
        plan.searches.push(
          ordinary
            ? { subQuestionId: '', family: 'papers', query: ordinary('papers') }
            : { subQuestionId: '', family: 'papers', query: st.title, study: { name: st.name, title: st.title } },
        );
      }
      // Only a study that can be told apart from what cites it (a title, or an arXiv id as its name) is searched
      // in preprints, and only the study itself is kept from that search. A bare name could keep nothing.
      const arxiv = arxivIdIn(st.name);
      if (preprintSearch && (st.title || arxiv)) {
        plan.searches.push(
          ordinary
            ? { subQuestionId: '', family: 'preprints', query: ordinary('preprints') }
            : { subQuestionId: '', family: 'preprints', query: st.title ?? arxiv!, study: { name: st.name, ...(st.title ? { title: st.title } : {}), only: true } },
        );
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
  const trail = (searches: SearchRecord[], gapCheck?: GapCheck) =>
    namedStudyTrail({
      studies: (plan.studies ?? []).map((st) => ({
        name: st.name,
        ...(st.title ? { title: st.title } : {}),
        searchIds: plan.searches.flatMap((s, i) => (s.study?.name === st.name ? [round1[i]!.record.id] : [])),
      })),
      ...(gapCheck ? { gapCheck } : {}),
      searches,
      sources: selection.sources,
    });
  if (!selection.sources.length) {
    // Nothing held. A skipped search (cap, step limit) or a failed one may have held the evidence, so the
    // task fails; only when every search ran and came back with nothing usable is "nothing found" the result.
    const skip = round1.find((r) => r.skipped)?.skipped;
    if (skip) throw stopFor(skip, 'select-1-00');
    const failed = round1.filter((r) => r.record.status === 'failed').length;
    if (failed) throw new PipelineStop('provider_error', 'select-1-00', `${failed} of ${round1.length} searches failed.`);
    const searches = round1.map((r) => r.record);
    return { plan, searches, responses, selection, skipped: false, noEvidence: true, namedStudies: trail(searches), searchedAt: new Date().toISOString(), questionKind };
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
        return { value: { modelVersion: r.modelVersion, usage: r.usage, ...acceptNames(r.text, sourcesNow, kind) }, costUsd: r.costUsd };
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
  const out: RetrievalOutput = { plan, searches, responses, selection, skipped, namedStudies: trail(searches, gapCheck), searchedAt: new Date().toISOString(), questionKind };
  if (gapCheck) out.gapCheck = gapCheck;
  return out;
}

/** Experiment arms (`experiments/INDEX.md`, "which harness gathers the evidence best"; and a different writing model). Unset, the task runs as the product does: the fixed pipeline and ctx.model writing. */
export interface PipelineArms {
  /** Gathers the evidence in place of research() (the agent-loop arms). */
  retrieve?: (ctx: PipelineContext) => Promise<RetrievalOutput>;
  /** Writes in place of ctx.model (a different writing model). */
  writer?: ModelClient;
}

/** The whole task: research, then write, check and render. */
export async function runPipeline(ctx: PipelineContext, arms: PipelineArms = {}): Promise<PipelineResult> {
  const r = await (arms.retrieve ?? research)(ctx);
  const notMentioned = r.selection.entities.filter((e) => !e.mentioned).map((e) => e.name);
  return writeReport(ctx, { question: ctx.question, sources: r.selection.sources, notMentioned, partial: r.skipped, searches: r.searches, searchedAt: r.searchedAt, namedStudies: r.namedStudies, ...(r.noEvidence ? { noEvidence: true as const } : {}) }, arms.writer ?? ctx.model);
}
