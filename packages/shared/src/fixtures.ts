// Example task views, one per status, for the web app's and the evals' tests.
// Illustrative data written by hand, not the output of a real run.
import type { Source, TaskView } from './index.ts';

const question = 'Does semaglutide reduce major adverse cardiovascular events in adults with obesity but without diabetes?';
const createdAt = '2026-12-12T10:00:00.000Z';
const limits = { capUsd: 0.4, maxSteps: 30, maxRuntimeMs: 480_000 };
const noCost = {
  spentUsd: 0,
  possiblyChargedUsd: 0,
  reservedUsd: 0,
  byKind: { valyuUsd: 0, modelUsd: 0, computeUsd: 0 },
};
const plan = [
  { id: 'q1', question: 'What did the cardiovascular outcomes trial of semaglutide in obesity find?', family: 'trials' as const },
  { id: 'q2', question: 'What do peer-reviewed reports say about MACE with semaglutide without diabetes?', family: 'papers' as const },
];

export const queuedTask: TaskView = {
  id: 'k3j9w2m4p8q1r7t5v6x0',
  status: 'queued',
  question,
  createdAt,
  version: 1,
  costUsd: 0,
  options: {},
  progress: { stage: 'queued', message: 'Waiting for a worker', stepsDone: 0, searches: [] },
  cost: noCost,
  limits,
  pollAfterMs: 2000,
};

export const runningTask: TaskView = {
  ...queuedTask,
  status: 'running',
  startedAt: '2026-12-12T10:00:02.000Z',
  version: 6,
  costUsd: 0.0071,
  options: { dateRange: { from: '2018-01-01' } },
  progress: {
    stage: 'searching',
    message: 'Searching clinical trials (2 of 4)',
    stepsDone: 2,
    plan,
    searches: [
      {
        id: 'search-1-00',
        round: 1,
        subQuestionId: 'q2',
        query: 'semaglutide major adverse cardiovascular events obesity without diabetes',
        family: 'papers',
        includedSources: ['valyu/valyu-pubmed'],
        dateRange: { from: '2018-01-01' },
        status: 'done',
        resultCount: 8,
        costUsd: 0.0025,
        ms: 2140,
      },
      {
        id: 'search-1-01',
        round: 1,
        subQuestionId: 'q1',
        query: 'semaglutide cardiovascular outcomes trial overweight obesity',
        family: 'trials',
        includedSources: ['valyu/valyu-clinical-trials'],
        dateRange: { from: '2018-01-01' },
        status: 'pending',
      },
    ],
  },
  cost: {
    spentUsd: 0.0071,
    possiblyChargedUsd: 0,
    reservedUsd: 0.3412,
    byKind: { valyuUsd: 0.0025, modelUsd: 0.0046, computeUsd: 0 },
  },
  pollAfterMs: 4000,
};

const trialSource: Source = {
  id: 'S1',
  url: 'https://clinicaltrials.gov/study/NCT03574597',
  title: 'Semaglutide Effects on Heart Disease and Stroke in Patients With Overweight or Obesity (SELECT)',
  links: [{ url: 'https://clinicaltrials.gov/study/NCT03574597', source: 'valyu/valyu-clinical-trials' }],
  source: 'valyu/valyu-clinical-trials',
  family: 'trials',
  valyuId: 'NCT03574597',
  publicationDate: '2018-10-24',
  metadata: { match_type: 'exact' },
  card: {
    kind: 'trial',
    nctId: 'NCT03574597',
    acronym: 'SELECT',
    phase: 'PHASE3',
    overallStatus: 'COMPLETED',
    enrollmentCount: 17604,
    conditions: 'Cardiovascular Disease, Overweight or Obesity',
    interventions: [{ type: 'DRUG', name: 'Semaglutide', armGroupLabels: 'Semaglutide' }],
    primaryOutcomes: [{ measure: 'Time to first occurrence of a MACE', timeFrame: 'Up to 59 months' }],
    registryNote: 'Data from ClinicalTrials.gov, reformatted by Valyu; may not reflect the registry\'s current record.',
  },
  passages: [
    {
      id: 'P1',
      sourceId: 'S1',
      order: 0,
      text: 'A randomised, double-blind trial of once-weekly semaglutide versus placebo in adults aged 45 or over with established cardiovascular disease and overweight or obesity, without diabetes.',
    },
  ],
  foundBy: ['search-1-01'],
};

const paperSource: Source = {
  id: 'S2',
  url: 'https://pubmed.ncbi.nlm.nih.gov/37952131/',
  title: 'Semaglutide and Cardiovascular Outcomes in Obesity without Diabetes',
  links: [
    { url: 'https://pubmed.ncbi.nlm.nih.gov/37952131/', source: 'valyu/valyu-pubmed' },
    { url: 'https://www.nejm.org/doi/full/10.1056/NEJMoa2307563', source: 'web' },
  ],
  source: 'valyu/valyu-pubmed',
  family: 'papers',
  sourceType: 'paper',
  valyuId: '37952131',
  publicationDate: '2023-12-14',
  authors: ['Lincoff AM', 'Brown-Frandsen K', 'Colhoun HM'],
  doi: '10.1056/NEJMoa2307563',
  metadata: {},
  card: {
    kind: 'paper',
    authors: ['Lincoff AM', 'Brown-Frandsen K', 'Colhoun HM'],
    publicationDate: '2023-12-14',
    doi: '10.1056/NEJMoa2307563',
    pmid: '37952131',
  },
  passages: [
    {
      id: 'P2',
      sourceId: 'S2',
      order: 0,
      text: 'A primary cardiovascular end-point event occurred in 6.5% of the patients in the semaglutide group and in 8.0% of those in the placebo group (hazard ratio, 0.80).',
    },
  ],
  foundBy: ['search-1-00'],
};

export const completedTask: TaskView = {
  ...runningTask,
  status: 'completed',
  outcome: 'complete',
  finishedAt: '2026-12-12T10:03:41.000Z',
  version: 19,
  costUsd: 0.1032,
  progress: {
    stage: 'done',
    message: 'Report ready',
    stepsDone: 7,
    plan,
    searches: [
      runningTask.progress.searches[0]!,
      {
        ...runningTask.progress.searches[1]!,
        status: 'done',
        resultCount: 4,
        costUsd: 0.02,
        ms: 3310,
      },
    ],
  },
  cost: {
    spentUsd: 0.1032,
    possiblyChargedUsd: 0,
    reservedUsd: 0,
    byKind: { valyuUsd: 0.0225, modelUsd: 0.0752, computeUsd: 0.0055 },
  },
  report: {
    markdown: [
      '## Answer',
      '',
      'In adults with cardiovascular disease and overweight or obesity but no diabetes, semaglutide was tested against placebo in a randomised, double-blind trial [P1](https://clinicaltrials.gov/study/NCT03574597). Fewer patients had a major cardiovascular event with semaglutide (6.5%) than with placebo (8.0%), a hazard ratio of 0.80 [P2](https://pubmed.ncbi.nlm.nih.gov/37952131/).',
      '',
      '## Sources',
      '',
      'S1. [Semaglutide Effects on Heart Disease and Stroke in Patients With Overweight or Obesity (SELECT)](https://clinicaltrials.gov/study/NCT03574597), ClinicalTrials.gov, 2018',
      'S2. [Semaglutide and Cardiovascular Outcomes in Obesity without Diabetes](https://pubmed.ncbi.nlm.nih.gov/37952131/), N Engl J Med, 2023',
    ].join('\n'),
    citationCheck: { cited: 2, resolved: 2 },
    numbersNotFound: [],
  },
  sources: [trialSource, paperSource],
  pollAfterMs: 0,
};

export const failedTask: TaskView = {
  ...runningTask,
  status: 'failed',
  outcome: 'provider_error',
  finishedAt: '2026-12-12T10:01:12.000Z',
  version: 9,
  costUsd: 0.0096,
  progress: {
    ...runningTask.progress,
    stage: 'searching',
    message: 'Stopped: search kept failing',
    searches: [
      runningTask.progress.searches[0]!,
      {
        ...runningTask.progress.searches[1]!,
        status: 'failed',
        error: 'The search service kept answering with a server error after 3 tries.',
      },
    ],
  },
  cost: {
    spentUsd: 0.0071,
    possiblyChargedUsd: 0.0025,
    reservedUsd: 0,
    byKind: { valyuUsd: 0.0025, modelUsd: 0.0046, computeUsd: 0.0019 },
  },
  error: {
    reason: 'provider_error',
    message: 'A service we depend on (search or the language model) kept failing after several tries. Submitting again later may work.',
    retryable: true,
    step: 'search-1-01',
    provider: 'valyu',
  },
  pollAfterMs: 0,
};

export const exampleTasks = { queuedTask, runningTask, completedTask, failedTask };
