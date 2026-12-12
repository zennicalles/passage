// A filled-in site file for tests only: invented numbers, so every section of the page renders.
import type { EvalsSite } from 'evals/site';

export const SAMPLE_SITE: EvalsSite = {
  placeholder: false,
  runId: 'sample-run', commit: 'abcdef1234567', ranAt: '2026-12-16T10:00:00Z',
  questionSet: { nQuestions: 40, nDev: 27, nHeldOut: 13, nStudies: 54, nReachable: 52 },
  retrieval: {
    arms: {
      baseline: { found: 20, total: 52, recall: 0.4, range: [0.3, 0.5], meanCostUsd: 0.012, meanSecs: 4 },
      off: { found: 34, total: 52, recall: 0.65, range: [0.55, 0.75], meanCostUsd: 0.06, meanSecs: 40 },
      control: { found: 36, total: 52, recall: 0.69, range: [0.59, 0.78], meanCostUsd: 0.08, meanSecs: 44 },
      on: { found: 39, total: 52, recall: 0.75, range: [0.66, 0.84], meanCostUsd: 0.08, meanSecs: 52 },
    },
    noiseFloor: { arm: 'off', diff: 0.01, range: [-0.04, 0.06] },
    comparisons: [
      { a: 'baseline', b: 'off', diff: 0.25, range: [0.15, 0.35], p: 0.001, nQuestions: 40, verdict: 'b_higher' },
      { a: 'control', b: 'on', diff: 0.06, range: [-0.02, 0.14], p: 0.12, nQuestions: 40, verdict: 'cannot_tell' },
    ],
    perQuestion: [
      { id: 'q01', kind: 'landmark', split: 'dev', question: 'Sample question one?', arms: { baseline: { found: 1, total: 2, costUsd: 0.01, secs: 3 }, on: { found: 2, total: 2, costUsd: 0.07, secs: 50 } } },
    ],
    foundOnlyByFollowUp: [
      { question: 'Sample question one?', study: 'SAMPLE-TRIAL', searchedFor: 'SAMPLE-TRIAL trial', namedIn: 'The SAMPLE-TRIAL study reported the primary outcome.' },
    ],
  },
  judge: {
    model: 'sample-model',
    misses: [{ faultType: 'flipped_finding', k: 18, n: 20, rate: 0.9, range: [0.7, 0.97], unsure: 1 }],
    pooled: { k: 50, n: 60, rate: 0.83, range: [0.72, 0.91] },
    handCheck: null,
    invalidQuotes: { k: 2, n: 300 },
  },
  rubric: null,
  reliability: [{ fault: 'duplicate_delivery', expected: 'one report', got: 'one report', fired: true, passed: true }],
  cost: { runValyuUsd: 1.7, runModelUsd: 6.2, perTaskMeanUsd: 0.09, perTaskMaxUsd: 0.14 },
  limits: ['Sample limit.'],
};
