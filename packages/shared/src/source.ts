import { z } from 'zod';
import { SourceFamily, SourceTier } from './lists.ts';

/** A cut of a source's text, about 900 characters. Numbered across the whole task: P1, P2, ... */
export const Passage = z.object({
  id: z.string().regex(/^P\d+$/),
  sourceId: z.string().regex(/^S\d+$/),
  /** Position within its source, so the panel can show the passage before and after. */
  order: z.number().int().nonnegative(),
  text: z.string().min(1).max(1500),
});
export type Passage = z.infer<typeof Passage>;

// Cards hold what the web app shows for each kind of source. A missing field is absent, never guessed:
// the web app prints "not provided".

const PaperFields = {
  authors: z.array(z.string()).optional(),
  citation: z.string().optional(),
  publicationDate: z.string().optional(),
  doi: z.string().optional(),
  pmid: z.string().optional(),
  pmcid: z.string().optional(),
  citationCount: z.number().int().nonnegative().optional(),
};

export const PaperCard = z.object({ kind: z.literal('paper'), ...PaperFields });
/** A preprint has the same fields as a paper but has not been peer reviewed. */
export const PreprintCard = z.object({ kind: z.literal('preprint'), ...PaperFields });

export const TrialIntervention = z.object({
  type: z.string(),
  name: z.string(),
  description: z.string().optional(),
  /** One string as the registry gives it: arm names can contain commas. */
  armGroupLabels: z.string().optional(),
});

export const TrialOutcome = z.object({
  measure: z.string(),
  timeFrame: z.string().optional(),
  description: z.string().optional(),
});

/** Field values are kept as Valyu returns them: phase is one string ("PHASE3"), conditions is never split. */
export const TrialCard = z.object({
  kind: z.literal('trial'),
  nctId: z.string(),
  acronym: z.string().optional(),
  phase: z.string().optional(),
  overallStatus: z.string().optional(),
  enrollmentCount: z.number().int().nonnegative().optional(),
  startDate: z.string().optional(),
  completionDate: z.string().optional(),
  resultsFirstPosted: z.string().optional(),
  conditions: z.string().optional(),
  interventions: z.array(TrialIntervention).optional(),
  primaryOutcomes: z.array(TrialOutcome).optional(),
  leadSponsor: z.string().optional(),
  /** Valyu's note that its copy may not match the registry's current record. */
  registryNote: z.string().optional(),
  /** Set when the text was cut short and later fields were dropped. */
  incomplete: z.literal(true).optional(),
  /** Whether enrollmentCount is the trial's actual or its planned (estimated) enrollment. */
  enrollmentType: z.enum(['actual', 'estimated']).optional(),
});

export const PatentCard = z.object({
  kind: z.literal('patent'),
  patentNumber: z.string(),
  kindCode: z.string().optional(),
  /** US patents only. */
  assignee: z.string().optional(),
  filingDate: z.string().optional(),
  publishedDate: z.string().optional(),
  numberOfClaims: z.number().int().nonnegative().optional(),
  ipc: z.string().optional(),
  country: z.string().optional(),
});

export const DrugLabelCard = z.object({
  kind: z.literal('drug_label'),
  dailymedId: z.string(),
  drug: z.string().optional(),
  labelDate: z.string().optional(),
});

export const WebCard = z.object({
  kind: z.literal('web'),
  domain: z.string(),
  pageDate: z.string().optional(),
  /** Web dates are often wrong (a 2023 paper's page can carry 2026); true unless a paper record confirmed the date. */
  pageDateUnreliable: z.boolean(),
});

/** For families with no card of their own (compounds). */
export const OtherCard = z.object({
  kind: z.literal('other'),
  valyuId: z.string(),
  publicationDate: z.string().optional(),
  reason: z.literal('no_card'),
});

export const SourceCard = z.discriminatedUnion('kind', [
  PaperCard,
  PreprintCard,
  TrialCard,
  PatentCard,
  DrugLabelCard,
  WebCard,
  OtherCard,
]);
export type SourceCard = z.infer<typeof SourceCard>;

/** One study or document, possibly merged from several search results. Valyu's fields are kept; nothing dropped. */
export const Source = z.object({
  /** S1, S2, ...: numbered once per task in select and stored, so a replay never renumbers. */
  id: z.string().regex(/^S\d+$/),
  url: z.string(),
  title: z.string(),
  /** Every URL a merged source came back under, with the dataset it came from. */
  links: z.array(z.object({ url: z.string(), source: z.string() })),
  /** Valyu dataset ID, e.g. 'valyu/valyu-pubmed', or 'web'. */
  source: z.string(),
  family: SourceFamily,
  /** Valyu's raw source_type: absent on trials and drug labels, 'report' on patents. */
  sourceType: z.string().optional(),
  /** Valyu's own id: an NCT number, 'dailymed-...', a PubMed id, ... */
  valyuId: z.string(),
  publicationDate: z.string().optional(),
  authors: z.array(z.string()).optional(),
  doi: z.string().optional(),
  citation: z.string().optional(),
  citationCount: z.number().int().nonnegative().optional(),
  abstract: z.string().optional(),
  relevanceScore: z.number().optional(),
  /** Valyu's free-form specialist fields, as returned. */
  metadata: z.record(z.string(), z.unknown()),
  /** Parsed by the backend, so the browser never parses source text. */
  card: SourceCard,
  passages: z.array(Passage),
  /** Ids of the searches that returned this source. */
  foundBy: z.array(z.string()),
  /**
   * On paper, preprint and web sources: the one trial registration (NCT number) the source's own text states.
   * It links the source to that trial's record; it does not say the source is the trial.
   */
  trialNctId: z.string().regex(/^NCT\d{8}$/).optional(),
  /** Set by code from card.kind and trialNctId; never "peer-reviewed", never "the trial's own paper". */
  tier: SourceTier.optional(),
});
export type Source = z.infer<typeof Source>;
