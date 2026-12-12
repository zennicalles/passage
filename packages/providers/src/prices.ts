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

/**
 * Gemini on Vertex AI, dollars per token, at the price from 1 January 2027 ($1.50 in, $7.50 out per million),
 * so the cap does not have to change mid-week. Thinking tokens are billed as output.
 */
export const MODEL_PRICE_USD = {
  inputPerToken: 1.5 / 1_000_000,
  outputPerToken: 7.5 / 1_000_000,
};

/**
 * Characters per token we assume when estimating a prompt's input tokens before sending it.
 * AN ESTIMATE, NOT YET CHECKED: it holds only if real input tokens never exceed characters / 3 on our passages
 * (trial JSON, numbers and chemical names tokenise densely). Check against usageMetadata on the first real calls.
 */
export const CHARS_PER_TOKEN_ESTIMATE = 3;
