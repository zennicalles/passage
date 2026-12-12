// Prices the budget reserves against. Valyu charges per result by dataset; the model per token.

/**
 * Dollars per result, from Valyu's pricing page and research's 88 saved searches (12 Dec 2026):
 * 1,600 credits per $10, so 0.05 credit = $0.0003125.
 */
export const VALYU_PRICE_PER_RESULT_USD: Readonly<Record<string, number>> = {
  'valyu/valyu-pubmed': 0.0003125,
  'valyu/valyu-arxiv': 0.0003125,
  'valyu/valyu-biorxiv': 0.0003125,
  'valyu/valyu-medrxiv': 0.0003125,
  'valyu/valyu-chemrxiv': 0.005,
  'valyu/valyu-clinical-trials': 0.005,
  web: 0.000625,
  'valyu/valyu-patents': 0.008,
  'valyu/valyu-patents-epo': 0.008,
  'valyu/valyu-drug-labels': 0.003,
  'valyu/valyu-chembl': 0.003,
  'valyu/valyu-pubchem': 0.003,
};

/** A dataset not in the table, or a search not limited to named datasets, is priced at the dearest we know. */
export const VALYU_MAX_PRICE_PER_RESULT_USD = Math.max(...Object.values(VALYU_PRICE_PER_RESULT_USD));

export interface ModelPrice {
  inputPerToken: number;
  outputPerToken: number;
}

/**
 * Gemini 3.8 Flash on Vertex AI, global endpoint, standard tier, dollars per token. Read on Google's page
 * (cloud.google.com/vertex-ai/generative-ai/pricing) on 12 Dec 2026: "introductory pricing of $0.75 / $3.75 per 1M
 * tokens input / output through December 31, 2026. Starting January 1, 2027, standard pricing of $1.5 / $7.5".
 * Output is "response and reasoning": thinking tokens are billed as output.
 */
export const MODEL_STANDARD_PRICE_USD: ModelPrice = { inputPerToken: 1.5 / 1_000_000, outputPerToken: 7.5 / 1_000_000 };
export const MODEL_INTRODUCTORY_PRICE_USD: ModelPrice = { inputPerToken: 0.75 / 1_000_000, outputPerToken: 3.75 / 1_000_000 };
/** The page gives no time zone; we switch at midnight UTC. */
export const MODEL_INTRODUCTORY_PRICE_ENDS_MS = Date.UTC(2027, 0, 1);

/** What a call made at this moment is charged: the recorded cost uses this. */
export function modelPriceAt(ms: number): ModelPrice {
  return ms < MODEL_INTRODUCTORY_PRICE_ENDS_MS ? MODEL_INTRODUCTORY_PRICE_USD : MODEL_STANDARD_PRICE_USD;
}

/** Reservations always use the standard price, so the cap needs no change on 1 January. */
export const MODEL_PRICE_USD: ModelPrice = MODEL_STANDARD_PRICE_USD;

/**
 * Characters per token we assume when estimating a prompt's input tokens before sending it.
 * AN ESTIMATE, NOT YET CHECKED: it holds only if real input tokens never exceed characters / 3 on our passages
 * (trial JSON, numbers and chemical names tokenise densely). Check against usageMetadata on the first real calls.
 */
export const CHARS_PER_TOKEN_ESTIMATE = 3;
