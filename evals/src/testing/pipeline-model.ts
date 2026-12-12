// A scripted model for the real research pipeline: a fixed plan, an empty gap check, and a writer that cites the
// first passage of the first three sources. Shared by the pipeline and worker fault tests.
import { createScriptedModel, type ScriptedReply } from '@research-service/providers/testing';
import { ProviderFailure, type ModelRequest } from '@research-service/shared';

export const QUESTION = 'What did the phase 3 trials of drug X show?';
export const PLAN = {
  subQuestions: [
    { question: 'Trial results in papers', family: 'papers', queries: ['drug X phase 3 trial results', 'drug X randomised trial outcomes'] },
    { question: 'Registered trials', family: 'trials', queries: ['drug X phase 3'] },
    { question: 'Coverage on the web', family: 'web', queries: ['drug X trial news'] },
  ],
  entities: [],
};

export const schemaHas = (r: ModelRequest, word: string) => JSON.stringify(r.responseSchema ?? {}).includes(word);

/** Planner, gap check and a writer that cites the first passage of the first three sources. */
export function pipelineModel(opts: { badWrites?: number; failAll?: boolean; refuseWriter?: boolean; plan?: unknown } = {}) {
  let writes = 0;
  const failures: string[] = [];
  const m = createScriptedModel((request): ScriptedReply => {
    if (opts.failAll) {
      failures.push('server');
      return { failure: new ProviderFailure('model', 'server', true, 1, 500) };
    }
    if (schemaHas(request, 'subQuestions')) return { json: opts.plan ?? PLAN };
    if (schemaHas(request, 'studies')) return { json: { studies: [] } };
    if (opts.refuseWriter) {
      failures.push('refused');
      return { failure: new ProviderFailure('model', 'refused', true, 1, 200) };
    }
    const body = JSON.parse(request.prompt) as { sources: { passages: { id: string }[] }[] };
    const bad = writes++ < (opts.badWrites ?? 0);
    const sentences = body.sources.slice(0, 3).map((s, i) => ({
      text: `Finding ${i + 1} from the sources.`, passageIds: bad ? [] : [s.passages[0]!.id], section: 0, paragraph: i,
    }));
    return { json: { headings: ['Answer'], sentences } };
  });
  return Object.assign(m, { failures });
}
