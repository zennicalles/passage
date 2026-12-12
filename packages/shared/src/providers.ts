import type { CostLine } from './task.ts';

// The two paid services the pipeline calls, as interfaces. The real clients and the fakes live in
// packages/providers; packages/research depends only on these types.

/** One search result as Valyu returns it (snake_case). Only the fields we read are typed; the rest is kept. */
export interface ValyuResult {
  id?: string;
  title?: string;
  url?: string;
  /** Dataset ID such as 'valyu/valyu-pubmed', or 'web'. */
  source?: string;
  /** A string for most datasets; an object or a list for structured ones (ChEMBL, PubChem). */
  content?: unknown;
  description?: string;
  source_type?: string;
  data_type?: string;
  publication_date?: string;
  doi?: string;
  pmid?: string;
  pmcid?: string;
  citation?: string;
  citation_count?: number;
  authors?: string[];
  abstract?: string;
  relevance_score?: number;
  metadata?: Record<string, unknown>;
  price?: number;
  length?: number;
  [key: string]: unknown;
}

/** The search options we use, named as in valyu-js. A response length is required: unset, one trial came back at 284,764 characters. */
export interface ValyuSearchOptions {
  searchType?: 'all' | 'web' | 'proprietary' | 'news';
  maxNumResults: number;
  includedSources?: string[];
  excludeSources?: string[];
  scopePolicy?: 'advisory' | 'strict';
  startDate?: string;
  endDate?: string;
  responseLength: 'short' | 'medium' | 'large' | 'max' | number;
  relevanceThreshold?: number;
  includeAbstracts?: boolean;
  sourceBiases?: Record<string, number>;
  instructions?: string;
  fastMode?: boolean;
  /** Leave unset: the client fills in the request's worst case × 1,000, so Valyu refuses a request dearer than we reserved. */
  maxPrice?: number;
}

export interface ValyuSearchResponse {
  txId: string | null;
  results: ValyuResult[];
  /** What Valyu charged, from total_deduction_dollars. */
  costUsd: number;
  warnings: { type: string; message: string }[];
  /** Valyu sometimes fills `error` on a successful search ("20 sources removed due to too low max price"). Not a failure. */
  notice?: string;
  /** Time for the attempt that succeeded. */
  ms: number;
  /** Attempts the client made (free retries only), including the one that succeeded. */
  attempts: number;
}

export interface ValyuClient {
  /**
   * One search. The client retries only what is free (429, a connection refused before sending) and times out
   * each attempt. Anything that may have been charged is thrown as ProviderFailure for runStep, which alone can
   * check the budget before trying again.
   */
  search(query: string, options: ValyuSearchOptions, signal: AbortSignal): Promise<ValyuSearchResponse>;
  /** The most one attempt can cost, in dollars: maxNumResults × the dearest per-result price among its sources. */
  worstCaseUsd(options: ValyuSearchOptions): number;
}

export interface ModelRequest {
  system: string;
  prompt: string;
  maxOutputTokens: number;
  /** JSON schema for structured output, when the step wants JSON back. */
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  /** How much the model thinks before answering. Unset: the model's default, which does think. Thinking is billed as output. */
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}

export interface ModelResponse {
  text: string;
  usage: { inputTokens: number; outputTokens: number; thoughtsTokens: number };
  /** The model version the service reports it used. */
  modelVersion: string;
  /** Usage × the price table. */
  costUsd: number;
  ms: number;
  attempts: number;
}

export interface ModelClient {
  /** One call, with the same retry rule as ValyuClient.search: the client retries only what is free. */
  generate(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse>;
  /** The most one attempt can cost: an upper bound on input tokens × input price + maxOutputTokens × output price. */
  worstCaseUsd(request: ModelRequest): number;
  /** The cost lines for one call's usage (input, output, thinking), at the prices that call was charged. */
  costLines?(usage: ModelResponse['usage'], model: string): CostLine[];
}

export type FailureKind =
  | 'rate_limited' // 429: never charged
  | 'server' // 5xx
  | 'timeout' // our own timer
  | 'network' // connection failed or dropped
  | 'rejected' // 400, 401, 403 with a code, 404: a fault on our side, never retried
  | 'out_of_credit' // 402
  | 'truncated' // the model hit its output limit: billed, not retried
  | 'refused'; // the model declined to answer: billed, not retried

/**
 * Thrown by a client for a failure it will not retry itself. runStep then decides: `rejected` and `out_of_credit`
 * end the step; `server`, `timeout` and `network` are tried again under a fresh reservation while the budget allows.
 */
export class ProviderFailure extends Error {
  override readonly name = 'ProviderFailure';
  readonly provider: 'valyu' | 'model';
  readonly kind: FailureKind;
  /** The request may have been charged: a timeout, a 5xx, or a connection lost after sending. Counted at its worst case. */
  readonly possiblyCharged: boolean;
  readonly attempts: number;
  readonly httpStatus: number | undefined;
  readonly code: string | undefined;
  /** The ledger step that failed; set by runStep when it gives up, so the task's error can name it. */
  step: string | undefined;
  /** What the call was charged, when that is known although it failed (a cut-off or refused answer). */
  readonly costUsd: number | undefined;

  constructor(
    provider: 'valyu' | 'model',
    kind: FailureKind,
    possiblyCharged: boolean,
    attempts: number,
    httpStatus?: number,
    code?: string,
    costUsd?: number,
  ) {
    super(`${provider} ${kind}${httpStatus ? ` (HTTP ${httpStatus}${code ? ` ${code}` : ''})` : ''} after ${attempts} attempt(s)`);
    this.provider = provider;
    this.kind = kind;
    this.possiblyCharged = possiblyCharged;
    this.attempts = attempts;
    this.httpStatus = httpStatus;
    this.code = code;
    this.costUsd = costUsd;
  }
}
