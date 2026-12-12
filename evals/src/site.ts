// The shape of site/evals.json, the one file the web app's /evals page reads at build time.
// Every rate is a fraction 0..1 with a 95% range [low, high]. A section that has not been measured yet is null,
// and the page must say "not measured yet", never show a number for it.
import { z } from 'zod';

export const Range = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
const Rate = z.object({ k: z.number().int(), n: z.number().int(), rate: z.number().min(0).max(1), range: Range });

// baseline = one plain search of the question as typed. off = our pipeline without the follow-up round.
// on = off's round 1 replayed, plus follow-up searches for the studies its sources name.
// control = off's round 1 replayed, plus the same number of extra searches worded from the plan's sub-questions.
export const Arm = z.enum(['baseline', 'off', 'control', 'on']);

const ArmSummary = z.object({
  found: z.number().int(), total: z.number().int(),   // expected studies found / reachable expected studies
  recall: z.number().min(0).max(1), range: Range,      // found / total, Wilson 95% range (first repeat)
  meanCostUsd: z.number(), meanSecs: z.number(),
});

const Comparison = z.object({
  a: Arm, b: Arm,
  diff: z.number(), range: z.tuple([z.number(), z.number()]),   // mean per-question recall b - a, paired by question
  p: z.number(), nQuestions: z.number().int(),
  verdict: z.enum(['b_higher', 'a_higher', 'cannot_tell']),     // needs both the range to exclude 0 and p < 0.05
});

const QuestionRow = z.object({
  id: z.string(), kind: z.string(), split: z.enum(['dev', 'heldOut']), question: z.string(),
  arms: z.partialRecord(Arm, z.object({ found: z.number().int(), total: z.number().int(), costUsd: z.number(), secs: z.number() })),
});

export const EvalsSite = z.object({
  placeholder: z.boolean(),                 // true until a real run wrote this file: the page must show a banner
  runId: z.string(), commit: z.string(), ranAt: z.string(),
  questionSet: z.object({ nQuestions: z.number().int(), nDev: z.number().int(), nHeldOut: z.number().int(),
    nStudies: z.number().int(), nReachable: z.number().int() }),
  retrieval: z.object({
    arms: z.partialRecord(Arm, ArmSummary),
    noiseFloor: z.object({ arm: Arm, diff: z.number(), range: z.tuple([z.number(), z.number()]) }).nullable(), // same arm run twice
    comparisons: z.array(Comparison),
    perQuestion: z.array(QuestionRow),
    foundOnlyByFollowUp: z.array(z.object({ question: z.string(), study: z.string(), searchedFor: z.string(), namedIn: z.string() })),
  }).nullable(),
  judge: z.object({
    model: z.string(),
    misses: z.array(Rate.extend({ faultType: z.string(), unsure: z.number().int() })),  // per planted fault type: k = caught
    pooled: Rate,
    handCheck: z.object({ checkedBy: z.string(), flagsWrong: Rate, passesWrong: Rate }).nullable(),
    invalidQuotes: z.object({ k: z.number().int(), n: z.number().int() }),
  }).nullable(),
  rubric: z.object({ judgeModel: z.string(), meanScore: z.number(), range: Range, meanReportChars: z.number() }).nullable(),
  reliability: z.array(z.object({ fault: z.string(), expected: z.string(), got: z.string().nullable(), fired: z.boolean(), passed: z.boolean() })),
  cost: z.object({ runValyuUsd: z.number(), runModelUsd: z.number(), perTaskMeanUsd: z.number().nullable(), perTaskMaxUsd: z.number().nullable() }),
  limits: z.array(z.string()),
});
export type EvalsSite = z.infer<typeof EvalsSite>;
