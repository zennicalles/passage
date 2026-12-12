import type { ValyuResult } from '@research-service/shared';

export type { ValyuResult };

/** The results one search returned, with the id of its search record ('search-1-03'). */
export interface SearchResults {
  searchId: string;
  results: ValyuResult[];
}
