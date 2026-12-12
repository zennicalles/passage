import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ARMS, savedPlans, searchList } from './test-support/default-path.ts';

// The default path's search list for 11 saved planner answers and each arm, as recorded in the golden file. A change
// that should not alter which searches run (a removed option, a renamed field) must leave every list as it was.
const golden = JSON.parse(readFileSync(new URL('../fixtures/plans/default-path-searches.json', import.meta.url), 'utf8')) as {
  searches: Record<string, Record<string, string[]>>;
};

describe('the default search list is unchanged on saved plans', () => {
  for (const plan of savedPlans()) {
    it(`${plan.id}: same searches, families and order in every arm`, async () => {
      for (const arm of ARMS) expect(await searchList(plan, arm)).toEqual(golden.searches[plan.id]![arm]);
    });
  }
});
