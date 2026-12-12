import type Anthropic from '@anthropic-ai/sdk';
import { createScriptedModel } from '@research-service/providers/testing';
import { ProviderFailure, Report, type ModelRequest } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { LOOP_LIMITS, loopTools, TOOL_MESSAGES, type ConverseClient, type ConverseRequest } from './harness.ts';
import { WRITER_SYSTEM } from './write-prompts.ts';
import { runPipelineInMemory, runRetrieval } from './retrieval.ts';
import { fakeValyu } from './test-support/fake-valyu.ts';

const noWait = { now: () => Date.now(), sleep: async () => {} };
const QUESTION = 'What did the phase 3 trials of SGLT2 inhibitors in heart failure show?';
const TRIALS_Q = 'SGLT2 inhibitor heart failure phase 3 cardiovascular death or worsening heart failure';
const PAPERS_Q = 'SGLT2 inhibitor heart failure preserved ejection fraction randomized trial';

type Call = { name: string; input: Record<string, unknown> };

/** A model that makes the given tool calls, one list per turn; an empty list ends with text. */
function scriptedConverse(turns: Call[][]): ConverseClient & { requests: ConverseRequest[] } {
  const requests: ConverseRequest[] = [];
  return {
    requests,
    model: 'fake',
    sdk: undefined as unknown as Anthropic,
    worstCaseUsd: () => 0.001,
    async converse(request) {
      requests.push(structuredClone(request));
      const calls = turns[requests.length - 1] ?? [];
      const content = calls.map((c, i) => ({ type: 'tool_use', id: `t${requests.length}-${i}`, name: c.name, input: c.input }) as Anthropic.ContentBlock);
      return {
        content: content.length ? content : [{ type: 'text', text: 'Done.', citations: null } as Anthropic.ContentBlock],
        stopReason: content.length ? 'tool_use' : 'end_turn',
        usage: { inputTokens: 1000, outputTokens: 100, thoughtsTokens: 0 },
        costUsd: 0.00015,
        model: 'fake',
      };
    },
  };
}

function writer() {
  return createScriptedModel((request: ModelRequest) => {
    if (request.system !== WRITER_SYSTEM) throw new Error('only the writer is called in a loop arm');
    const body = JSON.parse(request.prompt) as { sources: { id: string; passages: { id: string }[] }[] };
    const sentences = body.sources.slice(0, 3).map((s) => ({ text: `Source ${s.id} reports on the question.`, passageIds: [s.passages[0]!.id], section: 0, paragraph: 0 }));
    return { json: { headings: ['Answer'], sentences } };
  });
}

describe('loop arms', () => {
  it('B has one search tool, C one per allowed family; both can read more and finish', () => {
    expect(loopTools('loop-one', ['papers', 'trials', 'web']).map((t) => t.name)).toEqual(['search', 'read_more', 'finish']);
    expect(loopTools('loop-family', ['papers', 'trials']).map((t) => t.name)).toEqual(['search_papers', 'search_trials', 'read_more', 'finish']);
  });

  it('C: each turn and each search is its own step, and what the loop found goes to the same select and writer', async () => {
    const converse = scriptedConverse([
      [
        { name: 'search_trials', input: { query: TRIALS_Q } },
        { name: 'search_papers', input: { query: PAPERS_Q } },
      ],
      [{ name: 'read_more', input: { id: 'R1' } }],
      [{ name: 'finish', input: { reason: 'enough' } }],
    ]);
    const valyu = fakeValyu();
    const { result, ledger } = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu, model: writer(), converse, harness: 'loop-family', writerReserveUsd: 0.1, clock: noWait });
    expect([...ledger.steps.keys()]).toEqual(['turn-1-00', 'search-1-00', 'search-1-01', 'turn-1-01', 'turn-1-02', 'select-1-00', 'write-1-00', 'check-1-00']);
    expect(valyu.calls.map((c) => c.query)).toEqual([TRIALS_Q, PAPERS_Q]);
    expect(Report.safeParse(result.report).success).toBe(true);
    // The model saw the search results, then the text it asked to read.
    const toolResults = converse.requests[1]!.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
    expect(String(toolResults[0]!.content)).toMatch(/^\[R1\] \(trial, NCT\d{8}/);
    const more = converse.requests[2]!.messages.at(-1)!.content as Anthropic.ToolResultBlockParam[];
    expect(String(more[0]!.content).length).toBeGreaterThan(LOOP_LIMITS.snippetChars);
  });

  it('B sends every search to all sources, whatever the model calls it', async () => {
    const converse = scriptedConverse([[{ name: 'search', input: { query: TRIALS_Q } }], []]);
    const valyu = fakeValyu();
    const run = await runRetrieval(QUESTION, {}, { arm: 'off', valyu, model: writer(), converse, harness: 'loop-one', clock: noWait });
    expect(valyu.calls).toHaveLength(1);
    expect(valyu.calls[0]!.options.searchType).toBe('all');
    expect(run.harness).toBe('loop-one');
    expect(run.searches).toHaveLength(1);
  });

  it('code caps the searches whatever the model asks', async () => {
    const many = Array.from({ length: LOOP_LIMITS.maxSearches + 3 }, (_, i) => ({ name: 'search_web', input: { query: `query number ${i}` } }));
    const converse = scriptedConverse([many, []]);
    const valyu = fakeValyu();
    await expect(runRetrieval(QUESTION, {}, { arm: 'off', valyu, model: writer(), converse, harness: 'loop-family', maxSteps: 60, clock: noWait })).rejects.toThrow();
    // Every result was empty, so select had nothing; the point is the count.
    expect(valyu.calls).toHaveLength(LOOP_LIMITS.maxSearches);
  });

  it('stops at the turn limit', async () => {
    const turns = Array.from({ length: LOOP_LIMITS.maxTurns + 2 }, () => [{ name: 'search_trials', input: { query: TRIALS_Q } }]);
    const converse = scriptedConverse(turns);
    await runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: writer(), converse, harness: 'loop-family', maxSteps: 60, clock: noWait });
    expect(converse.requests).toHaveLength(LOOP_LIMITS.maxTurns);
  });

  it('when the cap skips a turn, the loop stops and the report is partial', async () => {
    const converse = scriptedConverse([[{ name: 'search_trials', input: { query: TRIALS_Q } }], [{ name: 'search_papers', input: { query: PAPERS_Q } }]]);
    // A reservation is released when its step ends, so the second turn must ask for more than the cap leaves.
    converse.worstCaseUsd = (r) => (r.messages.length > 1 ? 0.3 : 0.05);
    const run = await runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: writer(), converse, harness: 'loop-family', capUsd: 0.2, clock: noWait });
    expect(converse.requests).toHaveLength(1);
    expect(run.skipped).toBe(true);
    expect(run.selection.sources.length).toBeGreaterThan(0);
  });

  it('a failed turn ends the loop and the writer still writes, from what was found', async () => {
    const converse = scriptedConverse([[{ name: 'search_trials', input: { query: TRIALS_Q } }]]);
    const real = converse.converse.bind(converse);
    converse.converse = async (request, signal) => {
      if (converse.requests.length >= 1) {
        converse.requests.push(request);
        throw new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.004);
      }
      return real(request, signal);
    };
    const { result } = await runPipelineInMemory(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: writer(), converse, harness: 'loop-family', writerReserveUsd: 0.1, clock: noWait });
    expect(result.outcome).toBe('complete_partial');
    expect(Report.safeParse(result.report).success).toBe(true);
  });

  it('a replay returns the saved turns and searches without calling anything again', async () => {
    const script = [[{ name: 'search_trials', input: { query: TRIALS_Q } }], []];
    const first = await runRetrieval(QUESTION, {}, { arm: 'off', valyu: fakeValyu(), model: writer(), converse: scriptedConverse(script), harness: 'loop-family', clock: noWait });
    const again = scriptedConverse([]);
    const valyu = fakeValyu();
    const second = await runRetrieval(QUESTION, {}, { arm: 'off', valyu, model: writer(), converse: again, harness: 'loop-family', clock: noWait, replayAllFrom: first.ledger });
    expect(again.requests).toHaveLength(0);
    expect(valyu.calls).toHaveLength(0);
    expect(second.selection.sources.map((s) => s.title)).toEqual(first.selection.sources.map((s) => s.title));
  });
});

describe('every message a loop tool can send fires, and is the one meant', () => {
  const told = async (calls: Call[], opts: { capUsd?: number; worst?: (r: ConverseRequest) => number; valyu?: ReturnType<typeof fakeValyu> } = {}) => {
    const converse = scriptedConverse([[{ name: 'search_trials', input: { query: TRIALS_Q } }, ...calls], []]);
    if (opts.worst) converse.worstCaseUsd = opts.worst;
    const run = await runRetrieval(QUESTION, {}, { arm: 'off', valyu: opts.valyu ?? fakeValyu(), model: writer(), converse, harness: 'loop-family', maxSteps: 60, clock: noWait, ...(opts.capUsd ? { capUsd: opts.capUsd } : {}) });
    return run.loop!.told.slice(1).map((t) => t.text);
  };

  it('finished', async () => expect(await told([{ name: 'finish', input: { reason: 'enough' } }])).toEqual([TOOL_MESSAGES.finished]));
  it('no results', async () => expect(await told([{ name: 'search_web', input: { query: 'a query nobody saved' } }])).toEqual([TOOL_MESSAGES.noResults(false)]));
  it('the search failed', async () => {
    const valyu = fakeValyu({ 'a failing query': new ProviderFailure('valyu', 'server', false, 3, 500) });
    const [text] = await told([{ name: 'search_web', input: { query: 'a failing query' } }], { valyu });
    expect(text).toMatch(/^The search did not complete: The search service had an error\. Try again/);
  });
  it('no more room under the cap', async () => {
    // A trials search reserves $0.015 and the saved one costs that: a $0.025 cap has room for one, not two.
    const [text] = await told([{ name: 'search_trials', input: { query: 'second search' } }], { capUsd: 0.025, worst: () => 0.0001 });
    expect(text).toBe(TOOL_MESSAGES.noMoreRoom);
  });
  it('the search cap', async () => {
    const many = Array.from({ length: LOOP_LIMITS.maxSearches }, (_, i) => ({ name: 'search_web', input: { query: `query number ${i}` } }));
    expect((await told(many)).at(-1)).toBe(TOOL_MESSAGES.searchCap);
  });
  it('an empty query', async () => expect(await told([{ name: 'search_web', input: { query: '  ' } }])).toEqual([TOOL_MESSAGES.emptyQuery]));
  it('an unknown id', async () => expect(await told([{ name: 'read_more', input: { id: 'R999' } }])).toEqual([TOOL_MESSAGES.badId('R999')]));
  it('an unknown tool', async () =>
    expect(await told([{ name: 'search_everything', input: { query: 'x' } }])).toEqual([
      TOOL_MESSAGES.unknownTool('search_everything', loopTools('loop-family', ['papers', 'preprints', 'trials', 'web', 'patents', 'drug_labels', 'compounds']).map((t) => t.name)),
    ]));
  it('every message has a test above', () => expect(Object.keys(TOOL_MESSAGES).sort()).toEqual(['badId', 'emptyQuery', 'failed', 'finished', 'noMoreRoom', 'noResults', 'searchCap', 'unknownTool']));
});
