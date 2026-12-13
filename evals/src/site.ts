// The shape of site/evals.json, the one file the web app's /evals page reads at build time.
// Every rate is a fraction 0..1 with a 95% range [low, high]. A section that has not been measured yet is null,
// and the page must say "not measured yet", never show a number for it.
import { z } from 'zod';

export const Range = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
const Rate = z.object({ k: z.number().int(), n: z.number().int(), rate: z.number().min(0).max(1), range: Range });

// Each arm runs whole. baseline = one plain search of the question as typed (10 results).
// off = our pipeline with named-study search switched off. on = named-study search on: the planner's names and the
// follow-up step's are searched by name. control = switched off, with the same number of extra searches worded as
// ordinary queries.
export const Arm = z.enum(['baseline', 'off', 'control', 'on', 'loop']); // loop: E10's B arm, measured for comparison, not in the product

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

// A value with its 95% range, for numbers that are not a k/n count (a mean rubric score, a share pooled over runs).
const Value = z.object({ value: z.number(), range: z.tuple([z.number(), z.number()]) });

// One paired comparison between two named rows on one metric (questions are the pairs).
const MetricComparison = z.object({
  metric: z.string(), a: z.string(), b: z.string(),
  diff: z.number(), range: z.tuple([z.number(), z.number()]), p: z.number(), nQuestions: z.number().int(),
  verdict: z.enum(['b_higher', 'a_higher', 'cannot_tell']),
});

// What every arm or system is scored on, by the same code. null = not measured for this row.
const Scores = z.object({
  studiesFound: Rate.nullable(),       // expected studies found / reachable expected studies
  supportedShare: Rate.nullable(),     // report sentences the blind readers (or the chosen judge) label supported
  rubric: Value.nullable(),            // share of rubric criteria met, 0..1, mean over questions
  newestEvidence: Rate.nullable(),     // questions whose newest expected study the report cites / questions where measurable
  meanCostUsd: z.number().nullable(), meanSecs: z.number().nullable(),
  failed: z.object({ k: z.number().int(), n: z.number().int() }),   // tasks that ended failed / tasks run
});

const Caveat = { shows: z.string(), doesNotShow: z.string() };

export const EvalsSite = z.object({
  placeholder: z.boolean(),                 // true until a real run wrote this file: the page must show a banner
  // Superseded by notes: the built file no longer carries it (a test checks), kept optional for older files.
  provisional: z.record(z.string(), z.string()).optional(),
  // One plain note per section on how its numbers were made (repeats, prompt version, which sentences were read).
  notes: z.record(z.string(), z.string()).optional(),
  runId: z.string(), commit: z.string(), ranAt: z.string(),
  // The clipped run folder the site serves ("/evals-runs/<runId>/", with an index.json listing its files), and the
  // exact command that rebuilds this file's numbers from the full run folder at $0. null for a placeholder.
  runsUrl: z.string().nullable(), rerun: z.string().nullable(),
  questionSet: z.object({ nQuestions: z.number().int(), nDev: z.number().int(), nHeldOut: z.number().int(),
    nStudies: z.number().int(), nReachable: z.number().int() }),
  retrieval: z.object({
    arms: z.partialRecord(Arm, ArmSummary),
    noiseFloor: z.object({ arm: Arm, diff: z.number(), range: z.tuple([z.number(), z.number()]) }).nullable(), // same arm run twice
    comparisons: z.array(Comparison),
    perQuestion: z.array(QuestionRow),
    foundOnlyByFollowUp: z.array(z.object({ question: z.string(), study: z.string(), searchedFor: z.string(), namedIn: z.string() })),
    // The per-origin detail inside "on": of the expected studies "on" found, how many came in through a
    // named-study search from the plan, from the follow-up step, or only through ordinary searches.
    onOrigins: z.object({ found: z.number().int(), plan: z.number().int(), followUp: z.number().int(), onlyOrdinary: z.number().int() }).optional(),
  }).nullable(),
  judge: z.object({
    model: z.string(),
    misses: z.array(Rate.extend({ faultType: z.string(), unsure: z.number().int() })),  // per planted fault type: k = caught
    pooled: Rate,
    falseAlarms: Rate,                      // clean planted pairs flagged (a floor: clean sentences are near-verbatim)
    // Every model tried on the planted set, with the same prompt and settings; the judge is chosen from these by
    // catch rate and false alarms, not price.
    candidates: z.array(z.object({ model: z.string(), caught: Rate, falseAlarms: Rate, invalidQuotes: z.number().int(), costUsd: z.number() })),
    // Absent: no hand check of the judge's flags was made.
    handCheck: z.object({ checkedBy: z.string(), flagsWrong: Rate, passesWrong: Rate }).nullable().optional(),
    invalidQuotes: z.object({ k: z.number().int(), n: z.number().int() }),
    // The same judge run several times on the same real sentences: how many sentences changed verdict between runs.
    // Above ~5%, the verdict counted is the majority of three.
    selfAgreement: z.object({ runs: z.number().int(), changed: Rate, verdictCounted: z.string() }).nullable().optional(),
  }).nullable(),
  // Absent: no rubric scoring was run.
  rubric: z.object({ judgeModel: z.string(), meanScore: z.number(), range: Range, meanReportChars: z.number() }).nullable().optional(),
  // Real report sentences labelled by two readers of a larger model, blind to the system and to each other;
  // a third reader settles splits. The planted faults stay the only ground truth no model wrote.
  blindReaders: z.object({
    model: z.string(), nSentences: z.number().int(),
    agreement: Rate, kappa: Value,         // the two readers before tie-breaks
    judgeAgreement: Rate.nullable(),       // the chosen judge against the settled labels
    judgeCaught: Rate.nullable().optional(),       // sentences the readers flag that the judge also flags (real faults)
    judgeFalseAlarms: Rate.nullable().optional(),  // sentences the readers call supported that the judge flags
  }).nullable(),
  // Fixed pipeline against agent loops and writer models. Dev questions choose; heldOut gives the final number.
  harness: z.object({
    split: z.enum(['dev', 'heldOut']), nQuestions: z.number().int(),
    rows: z.array(z.object({
      id: z.string(), label: z.string(),
      pipeline: z.enum(['fixed', 'agent_one_tool', 'agent_many_tools', 'agent_code']), writer: z.string(),
      scores: Scores,
    })),
    comparisons: z.array(MetricComparison),
    ...Caveat,
  }).nullable(),
  // Valyu's own product on the same questions. Not like for like: its own breadth, time and output form.
  outside: z.object({
    product: z.string(), nQuestions: z.number().int(), notLikeForLike: z.literal(true),
    ours: z.object({ label: z.string(), scores: Scores }),
    theirs: z.object({ label: z.string(), scores: Scores }),
    // Per metric: whether it is measured the same way for both, and the paired verdict.
    metrics: z.array(z.object({ name: z.string(), sameMethod: z.boolean(), note: z.string(), comparison: MetricComparison.nullable() })),
    ...Caveat,
  }).nullable(),
  // A small sample of final reports read by the strongest model as a domain reviewer. One model's review, not a score.
  expertReview: z.object({
    model: z.string(), nReports: z.number().int(),
    objections: z.array(z.object({ theme: z.string(), count: z.number().int(), example: z.string() })),
    sentToResearch: z.boolean(),
  }).nullable().optional(),  // absent: no domain review was run
  reliability: z.array(z.object({ fault: z.string(), expected: z.string(), got: z.string().nullable(), fired: z.boolean(), passed: z.boolean() })),
  cost: z.object({ runValyuUsd: z.number(), runModelUsd: z.number(), spentAsOf: z.string().optional(), perTaskMeanUsd: z.number().nullable(), perTaskMaxUsd: z.number().nullable() }),
  limits: z.array(z.string()),
});
export type EvalsSite = z.infer<typeof EvalsSite>;
