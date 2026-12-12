// The shape of questions/questions.json. One question = what a user asks plus the studies a good answer needs.
import { z } from 'zod';

const nct = z.string().regex(/^NCT\d{8}$/);
const doi = z.string().regex(/^10\.\d{4,9}\/\S+$/);
const pmid = z.string().regex(/^\d{1,9}$/);
const arxiv = z.string().regex(/^\d{4}\.\d{4,5}$/);
const patent = z.string().regex(/^[A-Z]{2}\d{5,}[A-Z]?\d?$/);

// Every ID a study can come back under. Matching is on a result's own url/doi/id, never its text.
export const StudyIds = z
  .object({ nct: nct.optional(), doi: doi.optional(), pmid: pmid.optional(), arxiv: arxiv.optional(), patent: patent.optional() })
  .strict()
  .refine((ids) => Object.keys(ids).length > 0, 'a study needs at least one ID');

export const ExpectedStudy = z
  .object({
    study: z.string().min(2),
    side: z.string().optional(), // disagreement questions: which side of the argument this study is on
    ids: StudyIds,
  })
  .strict();

export const QuestionKind = z.enum(['landmark', 'time_scoped', 'disagreement', 'no_answer', 'outside_medicine']);

export const Question = z
  .object({
    id: z.string().regex(/^q\d{2}$/),
    kind: QuestionKind,
    question: z.string().min(10).max(2000),
    dateRange: z.object({ from: z.string().date().optional(), to: z.string().date().optional() }).strict().optional(),
    notes: z.string().optional(),
    expected: z.array(ExpectedStudy),
  })
  .strict()
  .superRefine((q, ctx) => {
    if (q.kind === 'time_scoped' && !q.dateRange) ctx.addIssue({ code: 'custom', message: 'time_scoped needs a dateRange' });
    if (q.kind !== 'no_answer' && q.expected.length === 0) ctx.addIssue({ code: 'custom', message: 'only no_answer may expect nothing' });
    if (q.kind === 'disagreement' && q.expected.some((s) => !s.side)) ctx.addIssue({ code: 'custom', message: 'disagreement studies need a side' });
  });

export const QuestionSet = z
  .object({ version: z.number().int(), about: z.string(), questions: z.array(Question).min(1) })
  .strict()
  .superRefine((set, ctx) => {
    const seen = new Set<string>();
    for (const q of set.questions) {
      if (seen.has(q.id)) ctx.addIssue({ code: 'custom', message: `duplicate id ${q.id}` });
      seen.add(q.id);
    }
  });

export type QuestionSet = z.infer<typeof QuestionSet>;
export type Question = z.infer<typeof Question>;
export type ExpectedStudy = z.infer<typeof ExpectedStudy>;
