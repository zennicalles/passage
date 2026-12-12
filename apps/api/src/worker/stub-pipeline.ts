// For tests: a pipeline with the shape that matters to the worker (one paid search, then one paid writer call).
import type { PipelineLimits, RunPipeline, ValyuSearchOptions } from '@research-service/shared';

export const limits: PipelineLimits = { plannerMaxOutputTokens: 1000, plannerMaxInputChars: 3000, writerMaxOutputTokens: 2000, writerMaxInputChars: 6000 };
export const searchOptions: ValyuSearchOptions = { includedSources: ['valyu/valyu-pubmed'], maxNumResults: 3, responseLength: 4000 };
export const writeRequest = { system: 'Write.', prompt: 'Sources...', maxOutputTokens: 2000 };

/** A pipeline with the shape that matters here: one paid search, then one paid writer call. */
export const stubPipeline: RunPipeline = async (ctx) => {
  await ctx.progress.totalSteps?.(2);
  await ctx.progress.stage('searching', 'Searching (1 of 1)');
  const search = await ctx.runStep({
    key: 'search-1-00',
    kind: 'valyu',
    worstCaseUsd: ctx.valyu.worstCaseUsd(searchOptions),
    run: async (signal) => {
      const r = await ctx.valyu.search('semaglutide outcomes', searchOptions, signal);
      return { value: r.results.length, costUsd: r.costUsd };
    },
  });
  if (search.status !== 'done') throw new Error('search skipped');
  await ctx.progress.stage('writing', 'Writing the report');
  const write = await ctx.runStep({
    key: 'write-1-00',
    kind: 'model',
    worstCaseUsd: ctx.model.worstCaseUsd(writeRequest),
    fromWriterReserve: true,
    run: async (signal) => {
      const r = await ctx.model.generate(writeRequest, signal);
      return { value: r.text, costUsd: r.costUsd };
    },
  });
  if (write.status !== 'done') throw new Error('write skipped');
  return {
    outcome: 'complete',
    report: { markdown: `${String(write.value)} (${String(search.value)} results)`, citationCheck: { cited: 0, resolved: 0 }, numbersNotFound: [] },
    sources: [],
    sentences: [],
    headings: [],
  };
};
