import { createScriptedModel, type ScriptedReply } from '@research-service/providers/testing';
import { NamedStudy, PipelineStop, ProviderFailure, Report, Source, type ModelRequest, type SearchRecord, type SourceFamily } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { GAP_SYSTEM, PLANNER_SYSTEM, PLANNER_SYSTEM_STUDIES, PLANNER_SYSTEM_STUDY_TITLES, TITLE_SYSTEM, VARIANT_SYSTEM } from './prompts.ts';
import { WRITER_SYSTEM } from './write-prompts.ts';
import { CUT_OFF_PROBLEM, acceptNames, fixFamilies, isBlog, namedStudyTrail, readPlan, readStudies, readTitles, readVariants, searchStatus, type Plan } from './pipeline.ts';
import { runPipelineInMemory, runRetrieval } from './retrieval.ts';
import { fakeValyu } from './test-support/fake-valyu.ts';
import { fixtureIndex } from './test-support/fixtures.ts';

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
  const body = JSON.parse(request.prompt) as { sources: { id: string; title: string; passages: { id: string }[] }[] };
  const sentences = body.sources.slice(0, 4).map((s, i) => ({
    text: `Source ${s.id} reports on the question.`,
    passageIds: broken && i === 0 ? [] : [s.passages[0]!.id],
    section: i < 2 ? 0 : 1,
    paragraph: 0,
  }));
  return { json: { headings: ['Answer', 'Evidence'], sentences } };
}

/** The saved Q2 plan names no expected studies, so every planner prompt gets the same answer. */
const PLANNERS = [PLANNER_SYSTEM, PLANNER_SYSTEM_STUDIES, PLANNER_SYSTEM_STUDY_TITLES];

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
    expect(result.report.markdown).toMatch(/## Answer[\s\S]*## Evidence[\s\S]*## Sources/);
    expect(result.report.citationCheck.cited).toBe(result.report.citationCheck.resolved);
    expect([...ledger.steps.keys()].sort()).toEqual(
      ['check-1-00', 'gap-1-00', 'plan-1-00', 'search-1-00', 'search-1-01', 'search-1-02', 'search-1-03', 'search-2-00', 'search-2-01', 'select-1-00', 'select-2-00', 'write-1-00'].sort(),
    );
    expect(stages.map((s) => s.stage)).toEqual(['planning', 'searching', 'selecting', 'searching', 'writing', 'checking']);
    expect(valyu.calls.slice(4).map((c) => c.query)).toEqual(r2Queries);
    expect(valyu.calls.every((c) => typeof c.options.responseLength === 'number' && c.options.maxPrice === undefined)).toBe(true);
  });

  it('a writer answer with an uncited sentence is asked again once, and a second failure ends invalid_output', async () => {
    const once = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: model({ brokenWrites: 1 }), writerReserveUsd: 0.1 });
    expect(once.ledger.steps.has('write-1-01')).toBe(true);
    expect(once.result.outcome).toBe('complete');
    const reask = JSON.parse([...once.ledger.steps.values()].length ? (once.ledger.steps.get('write-1-01')!.value as { text: string }).text : '{}');
    expect(reask.sentences[0].passageIds.length).toBe(1);

    await expect(
      runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: model({ brokenWrites: 2 }), writerReserveUsd: 0.1 }),
    ).rejects.toMatchObject({ name: 'PipelineStop', reason: 'invalid_output', step: 'check-1-00' });
  });

  it('a first answer cut off at the length limit is asked again, shorter, and the report completes', async () => {
    let writes = 0;
    const m = createScriptedModel((request) => {
      if (request.system === PLANNER_SYSTEM) return { json: q2Plan() };
      if (request.system === WRITER_SYSTEM && writes++ === 0) return { failure: new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.002) };
      if (request.system === WRITER_SYSTEM) {
        expect(JSON.parse(request.prompt).previousAttemptProblems).toEqual([CUT_OFF_PROBLEM]);
        return writerReply(request);
      }
      throw new Error('unknown step');
    });
    const { result } = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: m, writerReserveUsd: 0.1, clock: noWait });
    expect(result.outcome).toBe('complete');
    expect(writes).toBe(2);
  });

  it('a one-source "disagreement" is sent back once, and dropped if the second answer keeps it', async () => {
    const conflicting = (request: ModelRequest): ScriptedReply => {
      const reply = writerReply(request) as { json: { sentences: { text: string; passageIds: string[] }[] } };
      reply.json.sentences[0]!.text = 'One trial found a benefit, whereas another found none, so the results conflict.';
      return reply as ScriptedReply;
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
    expect(problems[1]![0]).toMatch(/^Sentence 0 sets one study against another but cites only source S\d+/);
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

  it('every search failing rethrows the failure, so the engine ends the task with its reason', async () => {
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

  it('item 22: a drug no source mentions ends no_evidence, with no round 2 and the searches kept', async () => {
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

  it('item 22: every search empty ends no_evidence', async () => {
    const plan = { subQuestions: [{ question: 'x', family: 'papers', queries: ['nothing saved for this query'] }], entities: [] };
    const run = await runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: model({ plan }), research: { families: 'model' } });
    expect(run.noEvidence).toBe(true);
  });

  it('item 22: nothing kept but a search failed ends provider_error, saying how many failed', async () => {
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

describe('E3: code makes sure every default family gets a search', () => {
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

describe('E12: the planner names the studies it expects', () => {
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
      { id: 'S1', title: 'DELIVER: dapagliflozin in HFpEF', card: { kind: 'paper' }, foundBy: ['s1'] },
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

  it('E19: each planned papers, trials or patents search gets a second wording; web and named-study searches do not', async () => {
    const run = async (queryVariants: boolean) => {
      const m = createScriptedModel((request) => {
        if (request.system === PLANNER_SYSTEM_STUDIES) return { json: q2Plan({ expectedStudies: [{ name: 'DELIVER', query: 'DELIVER dapagliflozin heart failure' }] }) };
        if (request.system === TITLE_SYSTEM) return { json: { titles: [] } };
        if (request.system === VARIANT_SYSTEM) {
          const { queries } = JSON.parse(request.prompt) as { queries: string[] };
          return { json: { variants: queries.map((q) => ({ query: q, variant: `reworded ${q}`.split(' ').slice(0, 8).join(' ') })) } };
        }
        throw new Error('unknown step');
      });
      const r = await runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: m, clock: noWait, research: { namedStudies: true, queryVariants } });
      return { r, asked: m.calls.map((c) => c.system) };
    };
    const off = await run(false);
    expect(off.asked).not.toContain(VARIANT_SYSTEM);
    const on = await run(true);
    expect(on.asked).toContain(VARIANT_SYSTEM);
    const variants = on.r.plan.searches.filter((s) => s.variant);
    const base = on.r.plan.searches.filter((s) => !s.study && !s.variant && s.family !== 'web');
    expect(variants.length).toBe(new Set(base.map((s) => s.query)).size);
    expect(variants.every((s) => s.query.startsWith('reworded') && s.family !== 'web')).toBe(true);
    expect(on.r.plan.searches.filter((s) => !s.variant)).toEqual(off.r.plan.searches);
    expect(on.r.plan.searches.length).toBeLessThanOrEqual(21);
  });

  it('readVariants keeps 3 to 10 words, different from the query, for asked queries only', () => {
    const text = JSON.stringify({ variants: [{ query: 'SGLT2 heart failure', variant: 'sodium glucose cotransporter 2 inhibitor cardiac failure' }, { query: 'SGLT2 heart failure', variant: 'second answer ignored here' }, { query: 'other', variant: 'not an asked query at all' }, { query: 'too short', variant: 'two words' }, { query: 'same words here', variant: 'Same Words Here' }] });
    expect([...readVariants(text, ['SGLT2 heart failure', 'too short', 'same words here']).entries()]).toEqual([['SGLT2 heart failure', 'sodium glucose cotransporter 2 inhibitor cardiac failure']]);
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
      return { run, planner: m.calls[0]!.system, asked: m.calls.map((c) => c.system), round1: run.searches.filter((s) => s.round === 1) };
    };
    const off = await runArm('off');
    const on = await runArm('on');
    const control = await runArm('control');

    expect(off.planner).toBe(PLANNER_SYSTEM);
    expect(off.run.plan.studies).toBeUndefined();
    expect(off.run.searches.some((s) => s.round === 2)).toBe(false);

    expect(on.planner).toBe(PLANNER_SYSTEM_STUDIES);
    // Each name to the registry and PubMed; DELIVER's paper also by its title (E15c). A one-word title is ignored.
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

  it('E15: with titles, PubMed is searched by the expected title and the registry by the name; a short title is ignored', async () => {
    const valyu = fakeValyu();
    const title = 'Dapagliflozin in heart failure with mildly reduced or preserved ejection fraction';
    const m = createScriptedModel((request) => {
      if (request.system === PLANNER_SYSTEM_STUDY_TITLES)
        return {
          json: q2Plan({
            expectedStudies: [
              { name: 'DELIVER', query: 'DELIVER dapagliflozin heart failure', title },
              { name: 'DAPA-HF', query: 'DAPA-HF dapagliflozin', title: 'DAPA-HF trial' },
            ],
          }),
        };
      throw new Error('unknown step');
    });
    const run = await runRetrieval(QUESTION, {}, { arm: 'off', valyu, model: m, clock: noWait, research: { namedStudies: true, studyTitles: true } });
    expect(run.searches.slice(-4).map((s) => `${s.family}:${s.query}`)).toEqual([
      'trials:DELIVER dapagliflozin heart failure',
      `papers:${title}`,
      'trials:DAPA-HF dapagliflozin',
      'papers:DAPA-HF dapagliflozin',
    ]);
    expect(run.plan.searches.slice(-4).map((s) => s.study)).toEqual([{ name: 'DELIVER' }, { name: 'DELIVER', title }, { name: 'DAPA-HF' }, { name: 'DAPA-HF' }]);
  });
});
