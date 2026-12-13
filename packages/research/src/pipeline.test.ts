import { createScriptedModel, type MemoryLedger, type ScriptedReply } from '@research-service/providers/testing';
import { NamedStudy, PipelineStop, ProviderFailure, Report, Source, type ModelRequest, type SearchRecord, type SourceFamily } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { GAP_SYSTEM, KIND_SYSTEM, PLANNER_SYSTEM, PLANNER_SYSTEM_STUDIES, TITLE_SYSTEM } from './prompts.ts';
import { WRITER_SYSTEM } from './write-prompts.ts';
import { CUT_OFF_PROBLEM, acceptNames, fixFamilies, isBlog, namedStudyTrail, readKind, readPlan, readStudies, readTitles, searchStatus, type Plan } from './pipeline.ts';
import { markCited } from './render.ts';
import { runPipelineInMemory, runRetrieval } from './retrieval.ts';
import { fakeValyu } from './test-support/fake-valyu.ts';
import { fixtureIndex } from './test-support/fixtures.ts';
import { scriptedWriterAnswer } from './test-support/writer-reply.ts';

/** runStep's retry waits, without the waiting. */
const noWait = { now: () => Date.now(), sleep: async () => {} };
const QUESTION = 'What did the phase 3 trials of SGLT2 inhibitors in heart failure show?';
const FAMILY: Record<string, SourceFamily> = { pubmed: 'papers', 'clinical-trials': 'trials', web: 'web' };

/** The planner's answer for Q2: the queries the research round ran, so the fake answers with saved responses. */
function q2Plan(extra: Record<string, unknown> = {}) {
  const planned = fixtureIndex.filter((f) => f.file.startsWith('plan-Q2-'));
  return {
    subQuestions: planned.map((f) => ({
      question: `Evidence from ${f.file}`,
      family: FAMILY[/plan-Q2-([a-z-]+?)(-\d)?\.json/.exec(f.file)![1]!],
      queries: [f.query],
    })),
    entities: [],
    ...extra,
  };
}
const r2Queries = fixtureIndex.filter((f) => f.file.startsWith('r2web-Q2-')).map((f) => f.query);

const passagesIn = (request: ModelRequest): { id: string; text: string }[] => {
  const body = JSON.parse(request.prompt) as { passages?: { id: string; text: string }[]; sources?: { passages: { id: string; text: string }[] }[] };
  return body.passages ?? body.sources!.flatMap((s) => s.passages);
};

/** The gap check: the two EMPEROR trials, as named in the passages, plus one invented and one held name. */
function gapReply(request: ModelRequest): ScriptedReply {
  const ps = passagesIn(request);
  const naming = (name: string) => ps.filter((p) => p.text.includes(name)).map((p) => p.id).slice(0, 2);
  return {
    json: {
      studies: [
        { name: 'EMPEROR-Preserved', passageIds: naming('EMPEROR-Preserved'), query: r2Queries[0] },
        { name: 'EMPEROR-Reduced', passageIds: naming('EMPEROR-Reduced'), query: r2Queries[1] },
        { name: 'IMAGINED-HF', passageIds: [ps[0]!.id], query: 'IMAGINED-HF trial' },
      ],
    },
  };
}

/** A writer that cites the first passage of the first four sources, with no numbers. */
function writerReply(request: ModelRequest, broken = false): ScriptedReply {
  return { json: scriptedWriterAnswer(request, { uncited: broken }) };
}

/** The saved Q2 plan names no expected studies, so every planner prompt gets the same answer. */
const PLANNERS = [PLANNER_SYSTEM, PLANNER_SYSTEM_STUDIES];

function model(opts: { plan?: unknown; gap?: boolean; brokenWrites?: number } = {}) {
  let writes = 0;
  return createScriptedModel((request) => {
    if (PLANNERS.includes(request.system)) return { json: opts.plan ?? q2Plan() };
    if (request.system === GAP_SYSTEM) return gapReply(request);
    if (request.system === WRITER_SYSTEM) return writerReply(request, writes++ < (opts.brokenWrites ?? 0));
    throw new Error('unknown step');
  });
}

describe('runPipelineInMemory on the saved Q2 searches', () => {
  it('arm on: plans, searches, follows the two EMPEROR trials, writes, checks and renders', async () => {
    const valyu = fakeValyu();
    const m = model();
    const { result, ledger, stages } = await runPipelineInMemory(QUESTION, {}, { arm: 'on', valyu, model: m, writerReserveUsd: 0.1 });

    expect(result.outcome).toBe('complete');
    expect(() => Report.parse(result.report)).not.toThrow();
    for (const s of result.sources) expect(() => Source.parse(s)).not.toThrow();
    expect(result.report.markdown).toMatch(/^\*\*Source S\d+ reports[\s\S]*## The evidence[\s\S]*## Sources/);
    expect(result.report.citationCheck.cited).toBe(result.report.citationCheck.resolved);
    expect([...ledger.steps.keys()].sort()).toEqual(
      ['check-1-00', 'domain-1-00', 'gap-1-00', 'plan-1-00', 'search-1-00', 'search-1-01', 'search-1-02', 'search-1-03', 'search-2-00', 'search-2-01', 'select-1-00', 'select-2-00', 'write-1-00'].sort(),
    );
    expect(stages.map((s) => s.stage)).toEqual(['planning', 'searching', 'selecting', 'searching', 'writing', 'checking']);
    expect(valyu.calls.slice(4).map((c) => c.query)).toEqual(r2Queries);
    expect(valyu.calls.every((c) => typeof c.options.responseLength === 'number' && c.options.maxPrice === undefined)).toBe(true);
  });

  it('a writer answer with an uncited sentence is asked again once; a second failure keeps the first answer without that sentence', async () => {
    const once = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: model({ brokenWrites: 1 }), writerReserveUsd: 0.1 });
    expect(once.ledger.steps.has('write-1-01')).toBe(true);
    expect(once.result.outcome).toBe('complete');
    const reask = JSON.parse([...once.ledger.steps.values()].length ? (once.ledger.steps.get('write-1-01')!.value as { text: string }).text : '{}');
    expect(reask.headline.passageIds.length).toBe(1);

    const twice = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: model({ brokenWrites: 2 }), writerReserveUsd: 0.1 });
    expect(twice.result.outcome).toBe('complete');
    expect(twice.result.report.writerFallback).toBe('first_answer');
    expect(twice.result.sentences.every((x) => x.passageIds.length > 0)).toBe(true);
    expect(twice.result.report.citationCheck.cited).toBe(twice.result.report.citationCheck.resolved);
  });

  it('a re-ask cut off at the length limit leaves the first answer, its faults taken out, and the task completes', async () => {
    let writes = 0;
    const m = createScriptedModel((request) => {
      if (request.system === PLANNER_SYSTEM) return { json: q2Plan() };
      if (request.system === WRITER_SYSTEM && writes++ === 0) return writerReply(request, true);
      if (request.system === WRITER_SYSTEM) return { failure: new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.002) };
      throw new Error('unknown step');
    });
    const { result, ledger } = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: m, writerReserveUsd: 0.1, clock: noWait });
    expect(writes).toBe(2);
    expect(ledger.steps.has('write-1-01')).toBe(true);
    expect(result.outcome).toBe('complete');
    expect(result.report.writerFallback).toBe('first_answer');
    expect(result.sentences.length).toBeGreaterThan(0);
    expect(result.sentences.every((x) => x.passageIds.length > 0)).toBe(true);
  });

  it('a first answer and a re-ask both cut off still end the task: there is no answer to keep', async () => {
    const m = createScriptedModel((request) => {
      if (request.system === PLANNER_SYSTEM) return { json: q2Plan() };
      if (request.system === WRITER_SYSTEM) return { failure: new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.002) };
      throw new Error('unknown step');
    });
    await expect(runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: m, writerReserveUsd: 0.1, clock: noWait })).rejects.toBeTruthy();
  });

  it('a first answer cut off at the length limit is asked again, shorter and at effort low, and the report completes', async () => {
    let writes = 0;
    const m = createScriptedModel((request) => {
      if (request.system === PLANNER_SYSTEM) return { json: q2Plan() };
      if (request.system === WRITER_SYSTEM && writes++ === 0) {
        expect(request.thinkingLevel).toBeUndefined();
        return { failure: new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.002) };
      }
      if (request.system === WRITER_SYSTEM) {
        expect(JSON.parse(request.prompt).previousAttemptProblems).toEqual([CUT_OFF_PROBLEM]);
        expect(request.thinkingLevel).toBe('low');
        return writerReply(request);
      }
      throw new Error('unknown step');
    });
    const { result } = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: m, writerReserveUsd: 0.1, clock: noWait });
    expect(result.outcome).toBe('complete');
    expect(result.report.writerFallback).toBe('effort_low');
    expect(writes).toBe(2);
  });

  it('a one-source "disagreement" is sent back once, and dropped if the second answer keeps it', async () => {
    const conflicting = (request: ModelRequest): ScriptedReply => {
      const answer = scriptedWriterAnswer(request);
      answer.evidence[0]!.sentences[0]!.text = 'One trial found a benefit, whereas another found none, so the results conflict.';
      return { json: answer };
    };
    const problems: string[][] = [];
    const m = createScriptedModel((request) => {
      if (request.system === PLANNER_SYSTEM) return { json: q2Plan() };
      if (request.system === WRITER_SYSTEM) {
        problems.push(JSON.parse(request.prompt).previousAttemptProblems ?? []);
        return conflicting(request);
      }
      throw new Error('unknown step');
    });
    const { result } = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: m, writerReserveUsd: 0.1, clock: noWait });
    expect(problems[1]![0]).toMatch(/^"One trial found a benefit[^"]*" sets one study against another but cites only source S\d+/);
    expect(result.outcome).toBe('complete');
    expect(result.sentences.some((s) => /conflict/.test(s.text))).toBe(false);
    expect(result.sentences.length).toBe(3);
  });

  it('runs short of paid steps: optional searches are skipped and the report is marked partial', async () => {
    const { result, ledger } = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: model(), writerReserveUsd: 0.1, maxSteps: 5 });
    expect(result.outcome).toBe('complete_partial');
    expect(result.report.note).toMatch(/partial/);
    expect(ledger.steps.has('write-1-00')).toBe(true);
  });

  it('tells progress how many searches to expect once the plan exists, and raises it when round 2 adds searches', async () => {
    const totals: number[] = [];
    const { ledger } = await runPipelineInMemory(QUESTION, {}, { arm: 'on', valyu: fakeValyu(), model: model(), writerReserveUsd: 0.1, clock: noWait, onTotalSteps: (n) => totals.push(n) });
    const searches = [...ledger.steps.keys()].filter((k) => k.startsWith('search-'));
    expect(totals).toEqual([searches.filter((k) => k.startsWith('search-1-')).length, searches.length]);
  });

  it('a failed follow-up check skips round 2 and the report is partial, not the task failed', async () => {
    const m = createScriptedModel((request) => {
      if (PLANNERS.includes(request.system)) return { json: q2Plan() };
      if (request.system === GAP_SYSTEM) return { failure: new ProviderFailure('model', 'refused', false, 1, 200, 'refusal') };
      return writerReply(request);
    });
    const { result, ledger } = await runPipelineInMemory(QUESTION, {}, { arm: 'on', valyu: fakeValyu(), model: m, writerReserveUsd: 0.1, clock: noWait });
    expect(result.outcome).toBe('complete_partial');
    expect([...ledger.steps.keys()].some((k) => k.startsWith('search-2-'))).toBe(false);
  });
});

describe('runRetrieval (for the evals)', () => {
  it('records what the gap check proposed, accepted and rejected, and why', async () => {
    const run = await runRetrieval(QUESTION, {}, { arm: 'on', valyu: fakeValyu(), model: model() });
    expect(run.gapCheck?.proposed.map((p) => p.name)).toEqual(['EMPEROR-Preserved', 'EMPEROR-Reduced', 'IMAGINED-HF']);
    expect(run.gapCheck?.accepted.map((a) => a.name)).toEqual(['EMPEROR-Preserved', 'EMPEROR-Reduced']);
    expect(run.gapCheck?.rejected).toEqual([{ name: 'IMAGINED-HF', reason: 'not_in_passage' }]);
    const r2 = run.searches.filter((s) => s.round === 2);
    expect(r2.map((s) => s.trigger?.name)).toEqual(['EMPEROR-Preserved', 'EMPEROR-Reduced']);
    expect(r2.every((s) => s.status === 'done')).toBe(true);
    expect(run.selection.sources.length).toBeGreaterThan(run.selection.newSourceIds.length);
    expect(run.promptHashes.writer).toMatch(/^[0-9a-f]{12}$/);
  });

  it('arm on can replay the off arm\'s round 1, plan included, paying only for round 2', async () => {
    const valyuOff = fakeValyu();
    const off = await runRetrieval(QUESTION, {}, { arm: 'off', valyu: valyuOff, model: model() });
    const valyuOn = fakeValyu();
    const m = model();
    const on = await runRetrieval(QUESTION, {}, { arm: 'on', valyu: valyuOn, model: m, replayRound1From: off.ledger });
    expect(valyuOn.calls.map((c) => c.query)).toEqual(r2Queries);
    expect(m.calls.map((c) => c.system)).toEqual([GAP_SYSTEM]);
    expect(on.plan).toEqual(off.plan);
    expect(on.selection.sources.slice(0, off.selection.sources.length).map((s) => s.id)).toEqual(off.selection.sources.map((s) => s.id));
  });

  it('arm control runs the same number of plain web searches, from the sub-questions', async () => {
    const valyu = fakeValyu();
    const run = await runRetrieval(QUESTION, {}, { arm: 'control', valyu, model: model() });
    const r2 = run.searches.filter((s) => s.round === 2);
    expect(r2).toHaveLength(3);
    expect(r2.every((s) => s.family === 'web' && !s.trigger)).toBe(true);
    expect(run.gapCheck).toEqual({ arm: 'control', proposed: [], accepted: [], rejected: [] });
  });

  it('one failing search is marked failed and the task goes on', async () => {
    const plan = q2Plan();
    const failing = plan.subQuestions[0]!.queries[0]!;
    const valyu = fakeValyu({ [failing]: new ProviderFailure('valyu', 'rejected', false, 1, 400) });
    const run = await runRetrieval(QUESTION, {}, { arm: 'off', valyu, model: model({ plan }) });
    expect(run.searches[0]).toMatchObject({ status: 'failed', error: 'The search service refused this search.' });
    expect(run.selection.sources.length).toBeGreaterThan(0);
  });

  it('every search failing rethrows the failure, so the worker ends the task with its reason', async () => {
    const plan = q2Plan();
    const overrides = Object.fromEntries(plan.subQuestions.map((s) => [s.queries[0]!, new ProviderFailure('valyu', 'rejected', false, 1, 400)]));
    await expect(runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(overrides), model: model({ plan }) })).rejects.toBeInstanceOf(
      ProviderFailure,
    );
  });

  it('one search out of credit ends the task with that failure, even when the others found sources', async () => {
    const plan = q2Plan();
    const broke = plan.subQuestions[1]!.queries[0]!;
    const valyu = fakeValyu({ [broke]: new ProviderFailure('valyu', 'out_of_credit', false, 1, 402) });
    await expect(runRetrieval(QUESTION, {}, { arm: 'off', valyu, model: model({ plan }) })).rejects.toMatchObject({ kind: 'out_of_credit' });
  });

  it('all searches failing rethrows a non-rejected failure before a rejected one', async () => {
    const plan = q2Plan();
    const overrides = Object.fromEntries(
      plan.subQuestions.map((s, i) => [s.queries[0]!, new ProviderFailure('valyu', i === 2 ? 'server' : 'rejected', false, 3, i === 2 ? 503 : 400)]),
    );
    await expect(runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(overrides), model: model({ plan }), clock: noWait })).rejects.toMatchObject({ kind: 'server' });
  });

  it('nothing found: a drug no source mentions ends no_evidence, with no round 2 and the searches kept', async () => {
    const q = 'Does zorbitinib improve survival in glioblastoma?';
    const plan = q2Plan({ entities: [{ name: 'zorbitinib', synonyms: [] }] });
    const m = model({ plan });
    const run = await runRetrieval(q, {}, { arm: 'on', valyu: fakeValyu(), model: m });
    expect(run.noEvidence).toBe(true);
    expect(run.selection.sources).toEqual([]);
    expect(run.searches.length).toBeGreaterThan(0);
    expect(run.searches.every((s) => s.round === 1 && (s.status === 'done' || s.status === 'empty'))).toBe(true);
    expect(m.calls.some((c) => c.system === GAP_SYSTEM)).toBe(false);
  });

  it('nothing found: every search empty ends no_evidence', async () => {
    const plan = { subQuestions: [{ question: 'x', family: 'papers', queries: ['nothing saved for this query'] }], entities: [] };
    const run = await runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: model({ plan }), research: { families: 'model' } });
    expect(run.noEvidence).toBe(true);
  });

  it('nothing kept but a search failed ends provider_error, saying how many failed', async () => {
    const plan = q2Plan({ entities: [{ name: 'zorbitinib', synonyms: [] }] });
    const first = plan.subQuestions[0]!.queries[0]!;
    const run = runRetrieval('Does zorbitinib work?', {}, { arm: 'off', valyu: fakeValyu({ [first]: new ProviderFailure('valyu', 'server', false, 3, 503) }), model: model({ plan }), clock: noWait });
    await expect(run).rejects.toBeInstanceOf(PipelineStop);
    await expect(run).rejects.toMatchObject({ reason: 'provider_error', detail: expect.stringMatching(/^1 of \d+ searches failed\.$/) });
  });
});

describe('readPlan', () => {
  it('falls back to the question as the query when the model answer is unusable', () => {
    const plan = readPlan('not json', QUESTION, ['papers', 'trials', 'web', 'patents']);
    expect(plan.fallback).toBe(true);
    expect(plan.searches.map((s) => s.family)).toEqual(['papers', 'trials', 'web']);
    expect(plan.searches.every((s) => s.query === QUESTION)).toBe(true);
  });

  it('keeps allowed families only, at most 6 queries with every first query before any second, and only entities the user wrote', () => {
    const text = JSON.stringify({
      subQuestions: [
        { question: 'a', family: 'papers', queries: ['a1', 'a2'] },
        { question: 'b', family: 'patents', queries: ['b1'] },
        { question: 'c', family: 'trials', queries: ['c1', 'c2'] },
        { question: 'd', family: 'web', queries: ['d1', 'd2'] },
        { question: 'e', family: 'papers', queries: ['e1', 'e2'] },
      ],
      entities: [{ name: 'empagliflozin', synonyms: ['Jardiance'] }, { name: 'dapagliflozin' }],
    });
    const plan = readPlan(text, 'Does empagliflozin help?', ['papers', 'trials', 'web']);
    expect(plan.searches.map((s) => s.query)).toEqual(['a1', 'c1', 'd1', 'e1', 'a2', 'c2']);
    expect(plan.items.map((i) => i.family)).toEqual(['papers', 'trials', 'web', 'papers']);
    expect(plan.entities).toEqual([{ name: 'empagliflozin', synonyms: ['Jardiance'] }]);
  });
});

describe('acceptNames', () => {
  const sources = [
    Source.parse({
      id: 'S1',
      url: 'https://clinicaltrials.gov/study/NCT03619213',
      title: 'DELIVER: Dapagliflozin Evaluation to Improve the LIVEs of Patients With PReserved Ejection Fraction Heart Failure',
      links: [],
      source: 'valyu/valyu-clinical-trials',
      family: 'trials',
      valyuId: 'NCT03619213',
      metadata: {},
      card: { kind: 'trial', nctId: 'NCT03619213', acronym: 'DELIVER' },
      passages: [{ id: 'P1', sourceId: 'S1', order: 0, text: 'Unlike DELIVER, the EMPEROR-Preserved trial enrolled patients ...' }],
      foundBy: [],
    }),
    Source.parse({
      id: 'S2',
      url: 'https://x.org/c',
      title: 'EMPEROR-Preserved: a promise fulfilled',
      links: [],
      source: 'web',
      family: 'web',
      valyuId: 'c',
      metadata: {},
      card: { kind: 'web', domain: 'x.org', pageDateUnreliable: true },
      passages: [{ id: 'P2', sourceId: 'S2', order: 0, text: 'A commentary.' }],
      foundBy: [],
    }),
  ];

  it('rejects names not in the cited passage, held as a trial record, repeated or bad; a commentary title does not count as held', () => {
    const r = acceptNames(
      JSON.stringify({
        studies: [
          { name: 'EMPEROR-Preserved', passageIds: ['P1'], query: 'EMPEROR-Preserved empagliflozin HFpEF' },
          { name: 'DELIVER', passageIds: ['P1'], query: 'DELIVER dapagliflozin' },
          { name: 'emperor-preserved', passageIds: ['P1'], query: 'again' },
          { name: 'PARAGON-HF', passageIds: ['P1'], query: 'PARAGON-HF' },
          { name: 'X', passageIds: ['P1'], query: 'x' },
        ],
      }),
      sources,
    );
    expect(r.accepted).toEqual([{ name: 'EMPEROR-Preserved', passageIds: ['P1'], query: 'EMPEROR-Preserved empagliflozin HFpEF' }]);
    expect(r.rejected).toEqual([
      { name: 'DELIVER', reason: 'already_held' },
      { name: 'emperor-preserved', reason: 'duplicate' },
      { name: 'PARAGON-HF', reason: 'not_in_passage' },
      { name: 'X', reason: 'bad_name' },
    ]);
  });

  it('holds a registry trial whose acronym field is empty, by the name in its brief title (EMPEROR-Preserved, ODYSSEY)', () => {
    const noAcronym = Source.parse({
      ...sources[0],
      id: 'S3',
      url: 'https://clinicaltrials.gov/study/NCT03057951',
      title: 'EMPagliflozin outcomE tRial in Patients With chrOnic heaRt Failure With Preserved Ejection Fraction (EMPEROR-Preserved)',
      valyuId: 'NCT03057951',
      card: { kind: 'trial', nctId: 'NCT03057951' },
      passages: [{ id: 'P3', sourceId: 'S3', order: 0, text: 'Registry record.' }],
    });
    const r = acceptNames(
      JSON.stringify({ studies: [{ name: 'EMPEROR-Preserved', passageIds: ['P1'], query: 'EMPEROR-Preserved results' }] }),
      [...sources, noAcronym],
    );
    expect(r.rejected).toEqual([{ name: 'EMPEROR-Preserved', reason: 'already_held' }]);
  });

  it('an unreadable answer proposes nothing', () => {
    expect(acceptNames('{', sources)).toEqual({ proposed: [], accepted: [], rejected: [] });
  });
});

describe('searchStatus', () => {
  const base = { txId: null, costUsd: 0, ms: 1, attempts: 1 };
  const warn = [{ type: 'source_unavailable', message: 'upstream failed' }];
  it.each([
    [[], [], 'empty'],
    [[], warn, 'failed'],
    [[{ id: 'a' }], warn, 'partial'],
    [[{ id: 'a' }], [], 'done'],
  ] as const)('%j results with warnings %j → %s', (results, warnings, status) => {
    expect(searchStatus({ ...base, results: [...results], warnings: [...warnings] })).toBe(status);
  });
});

describe('isBlog', () => {
  const web = (url: string, domain: string) =>
    Source.parse({
      id: 'S9', url, title: 't', links: [], source: 'web', family: 'web', valyuId: url, metadata: {},
      card: { kind: 'web', domain, pageDateUnreliable: true }, passages: [], foundBy: [],
    });

  it('marks blogs and newsletters, not journals or agencies', () => {
    expect(isBlog(web('https://mondayclinicalbrief.co.uk/blog/medical-journal-digest', 'mondayclinicalbrief.co.uk'))).toBe(true);
    expect(isBlog(web('https://someone.substack.com/p/x', 'someone.substack.com'))).toBe(true);
    expect(isBlog(web('https://www.nejm.org/doi/full/10.1056/NEJMoa2307563', 'nejm.org'))).toBe(false);
    expect(isBlog(web('https://www.fda.gov/news-events/press-announcements/x', 'fda.gov'))).toBe(false);
  });
});

describe('code makes sure every default family gets a search', () => {
  const plan = (families: SourceFamily[]): Plan => ({
    items: [{ id: 'q1', question: 'q', family: 'papers' }],
    searches: families.map((family, i) => ({ subQuestionId: 'q1', family, query: `query ${i}` })),
    entities: [],
    fallback: false,
  });

  it('adds a missing family with the most important query', () => {
    const fixed = fixFamilies(plan(['papers', 'papers']), ['papers', 'trials', 'web']);
    expect(fixed.searches.map((s) => `${s.family}:${s.query}`)).toEqual(['papers:query 0', 'papers:query 1', 'trials:query 0', 'web:query 0']);
  });

  it('stays inside six searches by dropping later queries of families that have more than one', () => {
    const fixed = fixFamilies(plan(['papers', 'papers', 'papers', 'papers', 'papers', 'papers']), ['papers', 'trials', 'web']);
    expect(fixed.searches).toHaveLength(6);
    expect(fixed.searches.filter((s) => s.family !== 'papers').map((s) => s.family)).toEqual(['trials', 'web']);
  });

  it('adds nothing the user did not allow', () => {
    expect(fixFamilies(plan(['papers']), ['papers']).searches).toHaveLength(1);
  });
});

describe('a question read as outside medicine', () => {
  const plan = (families: SourceFamily[]): Plan => ({
    items: [{ id: 'q1', question: 'q', family: 'papers' }],
    searches: families.map((family, i) => ({ subQuestionId: 'q1', family, query: `query ${i}` })),
    entities: [],
    fallback: false,
  });

  it('code forces preprints in place of the trial registry; clinical keeps today\'s families', () => {
    const all: SourceFamily[] = ['papers', 'preprints', 'trials', 'web'];
    expect(fixFamilies(plan(['papers']), all, 'non_clinical').searches.map((s) => s.family)).toEqual(['papers', 'preprints', 'web']);
    expect(fixFamilies(plan(['papers']), all, 'clinical').searches.map((s) => s.family)).toEqual(['papers', 'trials', 'web']);
    expect(fixFamilies(plan(['papers']), all)).toEqual(fixFamilies(plan(['papers']), all, 'clinical'));
  });

  it('a named study whose query lacks its name is searched by its bare name, never "<name> trial"', () => {
    const text = JSON.stringify({ subQuestions: [], expectedStudies: [{ name: 'LK-99 single crystal', query: 'copper lead apatite crystal' }] });
    expect(readStudies(text, 'non_clinical')).toEqual([{ name: 'LK-99 single crystal', query: 'LK-99 single crystal' }]);
    expect(readStudies(text)).toEqual([{ name: 'LK-99 single crystal', query: 'LK-99 single crystal trial' }]);
  });

  it('a follow-up name with no usable query is searched by its bare name', () => {
    const sources = [
      Source.parse({
        id: 'S1',
        url: 'https://arxiv.org/abs/2308.00001',
        title: 'A replication',
        links: [],
        source: 'valyu/valyu-arxiv',
        family: 'preprints',
        valyuId: 'a',
        metadata: {},
        card: { kind: 'preprint' },
        passages: [{ id: 'P1', sourceId: 'S1', order: 0, text: 'Unlike the Cu2S transition study, we see no drop.' }],
        foundBy: [],
      }),
    ];
    const text = JSON.stringify({ studies: [{ name: 'Cu2S transition study', passageIds: ['P1'], query: 'resistivity drop' }] });
    expect(acceptNames(text, sources, 'non_clinical').accepted[0]!.query).toBe('Cu2S transition study');
    expect(acceptNames(text, sources).accepted[0]!.query).toBe('Cu2S transition study trial results');
  });

  it('reads only the two kinds; anything else is no answer (and the task then reads clinical)', () => {
    expect(readKind('{"kind":"non_clinical"}')).toBe('non_clinical');
    expect(readKind('```json\n{"kind":"clinical"}\n```')).toBe('clinical');
    expect(readKind('{"kind":"physics"}')).toBeUndefined();
    expect(readKind('not json')).toBeUndefined();
  });
});

describe('the question kind step: asked beside the planner, replayed on resume, never added to an old task', () => {
  const kindModel = (kind: string | Error) =>
    createScriptedModel((request) => {
      if (request.system === KIND_SYSTEM) {
        if (kind instanceof Error) throw kind;
        return { json: { kind } };
      }
      if (request.system === PLANNER_SYSTEM_STUDIES) return { json: q2Plan() };
      throw new Error('unknown step');
    });
  const askedKind = (m: ReturnType<typeof kindModel>) => m.calls.filter((c) => c.system === KIND_SYSTEM).length;
  const run = (m: ReturnType<typeof kindModel>, replayAllFrom?: MemoryLedger) =>
    runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: m, clock: noWait, research: { namedStudies: true, titleSearch: false }, ...(replayAllFrom ? { replayAllFrom } : {}) });
  const without = (ledger: MemoryLedger, key: string) => ({ ...ledger, steps: new Map([...ledger.steps].filter(([k]) => k !== key)) }) as MemoryLedger;

  it('a new task asks once; outside medicine it searches no trials; the step is outside the call limit', async () => {
    const m = kindModel('non_clinical');
    const r = await run(m);
    expect(askedKind(m)).toBe(1);
    expect(r.questionKind).toEqual({ kind: 'non_clinical', by: 'model' });
    expect(r.searches.some((s) => s.family === 'trials')).toBe(false);
    expect(r.searches.some((s) => s.family === 'preprints')).toBe(true);
    // Every paid step counts toward the limit except the kind step.
    const paid = [...r.ledger.steps.values()].filter((st) => st.kind !== 'code');
    expect(paid.some((st) => st.key === 'domain-1-00')).toBe(true);
    expect(r.ledger.state().paidSteps).toBe(paid.length - 1);
  });

  it('a clinical answer leaves the searches exactly as a task without the step', async () => {
    const clinical = await run(kindModel('clinical'));
    const failed = await run(kindModel(new Error('no answer')));
    expect(clinical.questionKind).toEqual({ kind: 'clinical', by: 'model' });
    expect(failed.questionKind).toEqual({ kind: 'clinical', by: 'fallback' });
    expect(clinical.searches.map((s) => `${s.family}:${s.query}`)).toEqual(failed.searches.map((s) => `${s.family}:${s.query}`));
    expect(clinical.searches.some((s) => s.family === 'trials')).toBe(true);
  });

  it('an unreadable answer reads as clinical, by fallback', async () => {
    const r = await run(kindModel('physics'));
    expect(r.questionKind).toEqual({ kind: 'clinical', by: 'fallback' });
  });

  it('resume with both steps done: the kind is replayed, not asked again', async () => {
    const first = await run(kindModel('non_clinical'));
    const m = kindModel('clinical');
    const again = await run(m, first.ledger);
    expect(askedKind(m)).toBe(0);
    expect(again.questionKind).toEqual({ kind: 'non_clinical', by: 'model' });
    expect(again.searches.map((s) => s.query)).toEqual(first.searches.map((s) => s.query));
  });

  it('crash after the kind step, before the plan was recorded: the kind is replayed and the plan runs on it', async () => {
    const first = await run(kindModel('non_clinical'));
    const m = kindModel('clinical');
    const again = await run(m, without(first.ledger, 'plan-1-00'));
    expect(askedKind(m)).toBe(0);
    expect(again.questionKind).toEqual({ kind: 'non_clinical', by: 'model' });
    expect(again.searches.some((s) => s.family === 'trials')).toBe(false);
  });

  it('crash after the plan was recorded, before the kind step was: today\'s path, the step never runs (also a task saved before the step existed)', async () => {
    const first = await run(kindModel('non_clinical'));
    const m = kindModel('non_clinical');
    const again = await run(m, without(first.ledger, 'domain-1-00'));
    expect(askedKind(m)).toBe(0);
    expect(again.questionKind).toEqual({ kind: 'clinical', by: 'fallback' });
    expect(again.ledger.steps.has('domain-1-00')).toBe(false);
    const today = await run(kindModel(new Error('no answer')));
    expect(again.searches.map((s) => `${s.family}:${s.query}`).filter((q) => !q.startsWith('preprints'))).toEqual(
      today.searches.map((s) => `${s.family}:${s.query}`).filter((q) => !q.startsWith('preprints')),
    );
  });
});

describe('the planner names the studies it expects', () => {
  it('keeps usable names with a query that holds the name, five at most, no repeats', () => {
    const text = JSON.stringify({
      subQuestions: [],
      expectedStudies: [
        { name: 'DELIVER', query: 'DELIVER dapagliflozin preserved ejection fraction' },
        { name: 'deliver', query: 'DELIVER again' },
        { name: 'EMPEROR-Preserved', query: 'empagliflozin preserved ejection fraction' },
        { name: 'x', query: 'x trial' },
        ...['A1 study', 'B2 study', 'C3 study', 'D4 study'].map((name) => ({ name, query: `${name} heart failure` })),
      ],
    });
    expect(readStudies(text)).toEqual([
      { name: 'DELIVER', query: 'DELIVER dapagliflozin preserved ejection fraction' },
      { name: 'EMPEROR-Preserved', query: 'EMPEROR-Preserved trial' },
      { name: 'A1 study', query: 'A1 study heart failure' },
      { name: 'B2 study', query: 'B2 study heart failure' },
      { name: 'C3 study', query: 'C3 study heart failure' },
    ]);
  });

  it('sends each name to the trial registry and to PubMed after the planned searches', async () => {
    const valyu = fakeValyu();
    const m = createScriptedModel((request) => {
      if (request.system === PLANNER_SYSTEM_STUDIES) return { json: q2Plan({ expectedStudies: [{ name: 'DELIVER', query: 'DELIVER dapagliflozin heart failure' }] }) };
      throw new Error('unknown step');
    });
    const run = await runRetrieval(QUESTION, {}, { arm: 'off', valyu, model: m, clock: noWait, research: { namedStudies: true, titleSearch: false } });
    expect(run.plan.studies).toEqual([{ name: 'DELIVER', query: 'DELIVER dapagliflozin heart failure' }]);
    expect(run.searches.slice(-2).map((s) => `${s.family}:${s.query}`)).toEqual(['trials:DELIVER dapagliflozin heart failure', 'papers:DELIVER dapagliflozin heart failure']);
    expect(run.plan.searches.slice(-2).map((s) => s.study)).toEqual([{ name: 'DELIVER' }, { name: 'DELIVER' }]);
  });

  it('namedStudyTrail: found, not found, skipped near the cap, and the follow-up step\'s refusals with their reason', () => {
    const rec = (id: string, extra: Partial<SearchRecord> = {}) => ({ id, round: 1, query: 'q', family: 'trials', includedSources: [], status: 'done', resultCount: 1, ...extra }) as SearchRecord;
    const searches = [rec('s1'), rec('s2', { status: 'skipped_budget' }), rec('s3', { round: 2, trigger: { name: 'EMPEROR-Reduced', namedIn: ['P4'] } })];
    const sources = [
      { id: 'S1', title: 'Dapagliflozin in HFpEF (DELIVER): a randomised, double-blind trial', card: { kind: 'paper' }, foundBy: ['s1'] },
      { id: 'S2', title: 'A review citing DELIVER', card: { kind: 'paper' }, foundBy: ['other'] },
    ] as unknown as Source[];
    const trail = namedStudyTrail({
      studies: [
        { name: 'DELIVER', searchIds: ['s1'] },
        { name: 'SOLOIST', searchIds: ['s2'] },
      ],
      gapCheck: {
        arm: 'on',
        proposed: [
          { name: 'EMPEROR-Reduced', passageIds: ['P4'], query: 'q' },
          { name: 'IMAGINED', passageIds: ['P9'], query: 'q' },
        ],
        accepted: [{ name: 'EMPEROR-Reduced', passageIds: ['P4'], query: 'q' }],
        rejected: [{ name: 'IMAGINED', reason: 'not_in_passage' }],
      },
      searches,
      sources,
    });
    expect(trail).toEqual([
      { name: 'DELIVER', origin: 'plan', namedIn: [], searchIds: ['s1'], status: 'found_not_cited', sourceIds: ['S1'] },
      { name: 'SOLOIST', origin: 'plan', namedIn: [], searchIds: ['s2'], status: 'not_searched', sourceIds: [], reason: 'over_cap' },
      { name: 'EMPEROR-Reduced', origin: 'follow_up', namedIn: ['P4'], searchIds: ['s3'], status: 'not_found', sourceIds: [] },
      { name: 'IMAGINED', origin: 'follow_up', namedIn: ['P9'], searchIds: [], status: 'not_searched', sourceIds: [], reason: 'not_in_passage' },
    ]);
    for (const n of trail) expect(() => NamedStudy.parse(n)).not.toThrow();
  });

  describe('a named study is the study, not one matched source', () => {
    const rec = (id: string, extra: Partial<SearchRecord> = {}) => ({ id, round: 1, query: 'q', family: 'papers', includedSources: [], status: 'done', resultCount: 1, ...extra }) as SearchRecord;
    const paper = (id: string, title: string, foundBy: string[], trialNctId?: string, passage = `P${id.slice(1)}`) =>
      ({ id, title, card: { kind: 'paper' }, foundBy, passages: [{ id: passage, sourceId: id, order: 0, text: 'x' }], ...(trialNctId ? { trialNctId } : {}) }) as unknown as Source;
    const record = (id: string, nctId: string, acronym: string, foundBy: string[]) =>
      ({ id, title: `${acronym}: a trial`, card: { kind: 'trial', nctId, acronym }, foundBy, passages: [] }) as unknown as Source;

    it("the trial's main paper, found by another search and linked by its NCT id, makes the study cited (the dexamethasone case)", () => {
      // The live fault: the named search returned a secondary paper (S31); the main paper (S30) came from a planned search.
      const sources = [
        paper('S30', 'Effect of 12 mg vs 6 mg of Dexamethasone on Days Alive Without Life Support in Adults With COVID-19 and Severe Hypoxemia', ['s1'], 'NCT04509973'),
        paper('S31', 'Thromboembolic events in the COVID STEROID 2 trial', ['s2'], 'NCT04509973'),
      ];
      const [trail] = namedStudyTrail({ studies: [{ name: 'COVID STEROID 2', searchIds: ['s2'] }], searches: [rec('s1'), rec('s2')], sources });
      expect(trail!.sourceIds).toEqual(['S30', 'S31']);
      const cited = markCited([trail!], [{ text: 'Higher doses did not help [P30].', passageIds: ['P30'], section: 0, paragraph: 0 }], sources);
      expect(cited[0]!.status).toBe('found_cited');
    });

    it("a sibling trial's paper is not the study's own, even when the study's own title search returned it", () => {
      const dapaHf = 'Dapagliflozin in Patients with Heart Failure and Reduced Ejection Fraction';
      const deliverPaper = paper('S1', 'Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction.', ['s1'], 'NCT03619213');
      const [dapa] = namedStudyTrail({ studies: [{ name: 'DAPA-HF', title: dapaHf, searchIds: ['s1'] }], searches: [rec('s1')], sources: [deliverPaper] });
      expect(dapa).toMatchObject({ status: 'not_found', sourceIds: [] });

      const sustain6 = 'Semaglutide and Cardiovascular Outcomes in Patients with Type 2 Diabetes';
      const sources = [
        paper('S1', 'Oral Semaglutide and Cardiovascular Outcomes in Patients with Type 2 Diabetes.', ['s1'], 'NCT02692716'), // PIONEER 6
        record('S2', 'NCT01720446', 'SUSTAIN-6', ['s2']),
      ];
      const [sustain] = namedStudyTrail({ studies: [{ name: 'SUSTAIN-6', title: sustain6, searchIds: ['s1', 's2'] }], searches: [rec('s1'), rec('s2')], sources });
      expect(sustain!.sourceIds).toEqual(['S2']);
    });

    it('names whose sources are the same paper are one entry; names that are different papers, or only share a pooled analysis, stay apart', () => {
      const sources = [
        paper('S1', 'The First Room-Temperature Ambient-Pressure Superconductor', ['s1']),
        paper('S2', 'Superconductor Pb10-xCux(PO4)6O showing levitation at room temperature and atmospheric pressure and mechanism', ['s2']),
        paper('S3', 'DELIVER and DAPA-HF: a pooled analysis', ['s3', 's4']),
      ];
      const trail = namedStudyTrail({
        studies: [
          { name: 'Lee, Kim, Kwon LK-99 original preprint 2023', title: 'The first room-temperature ambient-pressure superconductor', searchIds: ['s1'] },
          { name: 'DELIVER', searchIds: ['s3'] },
          { name: 'DAPA-HF', searchIds: ['s4'] },
        ],
        gapCheck: {
          arm: 'on',
          proposed: [],
          accepted: [
            { name: 'The First Room-Temperature Ambient-Pressure Superconductor', passageIds: ['P7'], query: 'q' },
            { name: 'Superconductor Pb10-xCux(PO4)6O showing levitation at room temperature and atmospheric pressure and mechanism', passageIds: ['P8'], query: 'q' },
          ],
          rejected: [],
        },
        searches: [rec('s1'), rec('s3'), rec('s4'), rec('s5', { round: 2, trigger: { name: 'The First Room-Temperature Ambient-Pressure Superconductor', namedIn: ['P7'] } }), rec('s2', { round: 2, trigger: { name: 'Superconductor Pb10-xCux(PO4)6O showing levitation at room temperature and atmospheric pressure and mechanism', namedIn: ['P8'] } })],
        sources,
      });
      expect(trail.map((n) => [n.name.slice(0, 20), n.origin, n.sourceIds, n.namedIn])).toEqual([
        ['Lee, Kim, Kwon LK-99', 'plan', ['S1'], ['P7']],
        // A pooled analysis whose title names both is neither study's own, so it cannot join them.
        ['DELIVER', 'plan', [], []],
        ['DAPA-HF', 'plan', [], []],
        ['Superconductor Pb10-', 'follow_up', ['S2'], ['P8']],
      ]);
      expect(trail[0]!.searchIds).toEqual(['s1', 's5']);
    });

    it("a paper or page whose title only names the study is not its own; its registry record and its report are", () => {
      const sources = [
        paper('S1', 'Lessons From LEADER – All-round Leadership', ['s1']),
        paper('S2', 'SOLOIST-WHF and updated meta-analysis: SGLT2 inhibitors should be initiated in worsening heart failure', ['s1']),
        paper('S3', 'Efficacy and safety of retatrutide in people with type 2 diabetes (TRANSCEND-T2D-1): a double-blind, randomised, phase 3 trial', ['s1']),
        record('S4', 'NCT01179048', 'LEADER', ['s1']),
        paper('S5', 'PoseBusters: AI-based docking methods fail to generate physically valid poses or generalise to novel sequences \u2020 \u2020 Electronic supplementary information (ESI) available.', ['s9']),
      ];
      const own = (name: string, title?: string) => namedStudyTrail({ studies: [{ name, ...(title ? { title } : {}), searchIds: ['s1'] }], searches: [rec('s1'), rec('s9')], sources })[0]!.sourceIds;
      expect(own('LEADER')).toEqual(['S4']);
      expect(own('SOLOIST-WHF')).toEqual([]);
      expect(own('TRANSCEND-T2D-1')).toEqual(['S3']);
      expect(own('PoseBusters', 'PoseBusters: AI-based docking methods fail to generate physically valid poses or generalise to novel sequences')).toEqual(['S5']);
    });

    it('a source that only names the study is listed as related; with no own report the study stays not found', () => {
      const sources = [
        paper('S1', 'Efficacy and Safety of Dapagliflozin in the Elderly: Analysis From the DECLARE-TIMI 58 Study.', ['s1']),
        paper('S2', 'Lessons From LEADER – All-round Leadership', ['s2']),
        record('S3', 'NCT01179048', 'LEADER', ['s2']),
        paper('S4', 'A review naming DECLARE-TIMI 58, found by another search', ['s9']),
      ];
      const trail = namedStudyTrail({
        studies: [{ name: 'DECLARE-TIMI 58', searchIds: ['s1'] }, { name: 'LEADER', searchIds: ['s2'] }],
        searches: [rec('s1'), rec('s2'), rec('s9')],
        sources,
      });
      expect(trail[0]).toMatchObject({ name: 'DECLARE-TIMI 58', status: 'not_found', sourceIds: [], relatedSourceIds: ['S1'] });
      expect(trail[1]).toMatchObject({ name: 'LEADER', status: 'found_not_cited', sourceIds: ['S3'], relatedSourceIds: ['S2'] });
      // Citing a related source does not make the study cited.
      expect(markCited(trail, [{ text: 'x [P1].', passageIds: ['P1'], section: 0, paragraph: 0 }], sources)[0]!.status).toBe('not_found');
      const plain = namedStudyTrail({ studies: [{ name: 'SOLOIST-WHF', searchIds: ['s1'] }], searches: [rec('s1')], sources });
      expect(plain[0]).not.toHaveProperty('relatedSourceIds');
    });

    it('a study the plan named and the follow-up step named again is one entry, found if either search found it', () => {
      const sources = [paper('S1', 'Medusa: simple inference acceleration with multiple decoding heads', ['s9'])];
      const trail = namedStudyTrail({
        studies: [{ name: 'Medusa', title: 'Medusa: simple inference acceleration with multiple decoding heads', searchIds: ['s1'] }],
        gapCheck: { arm: 'on', proposed: [{ name: 'medusa', passageIds: ['P4'], query: 'q' }], accepted: [{ name: 'medusa', passageIds: ['P4'], query: 'q' }], rejected: [] },
        searches: [rec('s1'), rec('s9', { round: 2, trigger: { name: 'medusa', namedIn: ['P4'] } })],
        sources,
      });
      expect(trail).toEqual([{ name: 'Medusa', origin: 'plan', title: 'Medusa: simple inference acceleration with multiple decoding heads', namedIn: ['P4'], searchIds: ['s1', 's9'], status: 'found_not_cited', sourceIds: ['S1'] }]);
    });
  });

  it('readTitles keeps titles of 4 words or more for names that were asked about, matched loosely', () => {
    const text = JSON.stringify({
      titles: [
        { name: 'deliver', title: 'Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction' },
        { name: 'DAPA-HF', title: '' },
        { name: 'SELECT', title: 'Semaglutide outcomes' },
        { name: 'NOT-ASKED', title: 'A title for a study nobody asked about' },
      ],
    });
    expect([...readTitles(text, ['DELIVER', 'DAPA-HF', 'SELECT'])]).toEqual([['DELIVER', 'Dapagliflozin in Heart Failure with Mildly Reduced or Preserved Ejection Fraction']]);
    expect(readTitles('not json', ['DELIVER']).size).toBe(0);
  });

  it('one switch: arm off names no studies, arm on searches each name, arm control spends the same searches on ordinary queries', async () => {
    const studies = [{ name: 'DELIVER', query: 'DELIVER dapagliflozin heart failure' }, { name: 'DAPA-HF', query: 'DAPA-HF dapagliflozin' }];
    const title = 'Dapagliflozin in heart failure with mildly reduced or preserved ejection fraction';
    const scripted = () =>
      createScriptedModel((request) => {
        if (request.system === PLANNER_SYSTEM) return { json: q2Plan() };
        if (request.system === PLANNER_SYSTEM_STUDIES) return { json: q2Plan({ expectedStudies: studies }) };
        if (request.system === TITLE_SYSTEM) return { json: { titles: [{ name: 'DELIVER', title }, { name: 'DAPA-HF', title: 'unknown' }] } };
        if (request.system === GAP_SYSTEM) return { json: { studies: [] } };
        throw new Error('unknown step');
      });
    const runArm = async (arm: 'off' | 'on' | 'control') => {
      const m = scripted();
      const run = await runRetrieval(QUESTION, {}, { arm, valyu: fakeValyu(), model: m, clock: noWait });
      // The question-kind call runs beside the planner and is left out here.
      const calls = m.calls.filter((c) => c.system !== KIND_SYSTEM);
      return { run, planner: calls[0]!.system, asked: calls.map((c) => c.system), round1: run.searches.filter((s) => s.round === 1) };
    };
    const off = await runArm('off');
    const on = await runArm('on');
    const control = await runArm('control');

    expect(off.planner).toBe(PLANNER_SYSTEM);
    expect(off.run.plan.studies).toBeUndefined();
    expect(off.run.searches.some((s) => s.round === 2)).toBe(false);

    expect(on.planner).toBe(PLANNER_SYSTEM_STUDIES);
    // Each name to the registry and PubMed; DELIVER's paper also by its title. A one-word title is ignored.
    expect(on.round1.length).toBe(off.round1.length + 5);
    expect(on.run.plan.searches.slice(-5).map((s) => `${s.family}:${s.study?.name}`)).toEqual(['trials:DELIVER', 'papers:DELIVER', 'papers:DELIVER', 'trials:DAPA-HF', 'papers:DAPA-HF']);
    expect(on.run.plan.searches.at(-3)).toMatchObject({ query: title, study: { name: 'DELIVER', title } });

    // Control: the same planner call and the same extra searches in the same families, with no name in any of them.
    expect(control.planner).toBe(PLANNER_SYSTEM_STUDIES);
    expect(off.asked.includes(TITLE_SYSTEM)).toBe(false);
    expect(on.asked.includes(TITLE_SYSTEM) && control.asked.includes(TITLE_SYSTEM)).toBe(true);
    expect(control.round1.map((s) => s.family)).toEqual(on.round1.map((s) => s.family));
    const extra = control.run.plan.searches.slice(-5);
    expect(extra.every((s) => !s.study && !/DELIVER|DAPA-HF/.test(s.query))).toBe(true);
    expect(extra[0]!.query).toBe(QUESTION.replace(/\s+/g, ' ').trim().slice(0, 200).trim());
    for (const family of ['trials', 'papers'] as const) {
      const queries = control.round1.filter((s) => s.family === family).map((s) => s.query);
      expect(new Set(queries).size).toBe(queries.length);
    }
    expect(control.run.plan.studies).toBeUndefined();
    expect(control.run.namedStudies).toEqual([]);
    expect(off.run.namedStudies).toEqual([]);
    expect(on.run.namedStudies.map((n) => [n.name, n.origin, n.searchIds.length, n.title ?? ''])).toEqual([
      ['DELIVER', 'plan', 3, title],
      ['DAPA-HF', 'plan', 2, ''],
    ]);
    expect(on.run.namedStudies.every((n) => n.status !== 'found_cited')).toBe(true);
    expect(control.run.searches.filter((s) => s.round === 2).every((s) => !s.trigger)).toBe(true);
  });

  it('when the plan searches preprints, a study with a title or an arXiv id is also searched there; a bare name is not; the control arm matches', async () => {
    const studies = [
      { name: 'LK-99', query: 'LK-99 room temperature superconductor' },
      { name: 'Medusa', query: 'decoding heads' },
      { name: 'arXiv 2302.01318', query: 'speculative sampling arXiv 2302.01318' },
    ];
    const title = 'The first room-temperature ambient-pressure superconductor';
    const withPreprints = (extra: Record<string, unknown> = {}) => {
      const plan = q2Plan(extra);
      return { ...plan, subQuestions: [...plan.subQuestions, { question: 'What do preprints report?', family: 'preprints', queries: ['LK-99 replication preprints'] }] };
    };
    const scripted = () =>
      createScriptedModel((request) => {
        if (request.system === PLANNER_SYSTEM) return { json: withPreprints() };
        if (request.system === PLANNER_SYSTEM_STUDIES) return { json: withPreprints({ expectedStudies: studies }) };
        if (request.system === TITLE_SYSTEM) return { json: { titles: [{ name: 'LK-99', title }] } };
        if (request.system === GAP_SYSTEM) return { json: { studies: [] } };
        throw new Error('unknown step');
      });
    const round1 = async (arm: 'on' | 'control') => {
      const run = await runRetrieval(QUESTION, {}, { arm, valyu: fakeValyu(), model: scripted(), clock: noWait });
      return run.plan.searches;
    };
    const on = await round1('on');
    const preprints = on.filter((s) => s.study && s.family === 'preprints');
    expect(preprints.map((s) => [s.query, s.study])).toEqual([
      [title, { name: 'LK-99', title, only: true }],
      ['2302.01318', { name: 'arXiv 2302.01318', only: true }],
    ]);
    const control = await round1('control');
    expect(control.map((s) => s.family)).toEqual(on.map((s) => s.family));
    expect(control.every((s) => !s.study)).toBe(true);
  });
});
