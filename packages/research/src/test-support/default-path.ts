// The search list the pipeline builds from a saved planner answer, with no paid call: the planner and the title
// call are scripted, and every search comes back empty, so the task ends after round 1. A change meant to leave the
// default path alone is checked against the list saved before the change (fixtures/plans/default-path-searches.json).
import { readFileSync } from 'node:fs';
import { valyuWorstCaseUsd } from '@research-service/providers';
import { createScriptedModel } from '@research-service/providers/testing';
import type { PipelineContext, ValyuClient } from '@research-service/shared';
import { PLANNER_SYSTEM, PLANNER_SYSTEM_STUDIES, TITLE_SYSTEM } from '../prompts.ts';
import { runRetrieval } from '../retrieval.ts';

export interface SavedPlan {
  id: string;
  question: string;
  plannerText: string;
}

export const ARMS: PipelineContext['followUpArm'][] = ['off', 'control', 'on'];

export function savedPlans(): SavedPlan[] {
  const file = new URL('../../fixtures/plans/saved-plans.json', import.meta.url);
  return (JSON.parse(readFileSync(file, 'utf8')) as { plans: SavedPlan[] }).plans;
}

const emptyValyu: ValyuClient = {
  worstCaseUsd: valyuWorstCaseUsd,
  async search() {
    return { txId: 'empty', results: [], costUsd: 0, warnings: [], ms: 0, attempts: 1 };
  },
};

/** Every search of round 1, in order, as "family | query | datasets". */
export async function searchList(plan: SavedPlan, arm: PipelineContext['followUpArm']): Promise<string[]> {
  const model = createScriptedModel((request) => {
    if (request.system === PLANNER_SYSTEM || request.system === PLANNER_SYSTEM_STUDIES) return { text: plan.plannerText };
    if (request.system === TITLE_SYSTEM) {
      // A fixed title per name, so the title searches are part of the list.
      const { studies } = JSON.parse(request.prompt) as { studies: string[] };
      return { json: { titles: studies.map((name) => ({ name, title: `The main results paper of the ${name} study` })) } };
    }
    throw new Error(`unexpected model call: ${request.system.slice(0, 40)}`);
  });
  const run = await runRetrieval(plan.question, {}, { arm, valyu: emptyValyu, model, clock: { now: () => Date.now(), sleep: async () => {} } });
  return run.searches.map((s) => `${s.family} | ${s.query} | ${s.includedSources.join(',')}`);
}
