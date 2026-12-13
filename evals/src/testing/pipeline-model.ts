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
/** The writer's schema has a headline; the follow-up check's has studies and no headline (the writer's has both). */
export const isWriter = (r: ModelRequest) => schemaHas(r, 'headline');
export const isFollowUp = (r: ModelRequest) => schemaHas(r, 'studies') && !isWriter(r);
/** The question-kind call: its schema is the only one with the non_clinical value. */
export const isKind = (r: ModelRequest) => schemaHas(r, 'non_clinical');

/** Planner, gap check and a writer that cites the first passage of the first three sources. */
export function pipelineModel(opts: { badWrites?: number; failAll?: boolean; refuseWriter?: boolean; cutOffWriter?: boolean; cutOffReAsk?: boolean; plan?: unknown } = {}) {
  let writes = 0, writerCalls = 0;
  const failures: string[] = [];
  const m = createScriptedModel((request): ScriptedReply => {
    // The question-kind call runs beside the planner; it is not what these rows test, so it always answers clinical.
    if (isKind(request)) return { json: { kind: 'clinical' } };
    if (opts.failAll) {
      failures.push('server');
      return { failure: new ProviderFailure('model', 'server', true, 1, 500) };
    }
    if (schemaHas(request, 'subQuestions')) return { json: opts.plan ?? PLAN };
    if (isFollowUp(request)) return { json: { studies: [] } };
    // The first writer answer ends at the output limit, as a long report can; the writer asks once more at effort low.
    if (opts.cutOffWriter && writerCalls++ === 0) {
      failures.push('truncated');
      return { failure: new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.002) };
    }
    // The first answer fits but has one uncited sentence, so the writer asks again; that re-ask ends at the output limit.
    if (opts.cutOffReAsk && writerCalls++ === 1) {
      failures.push('truncated');
      return { failure: new ProviderFailure('model', 'truncated', false, 1, 200, 'max_tokens', 0.002) };
    }
    if (opts.refuseWriter) {
      failures.push('refused');
      return { failure: new ProviderFailure('model', 'refused', true, 1, 200) };
    }
    const body = JSON.parse(request.prompt) as { sources: { passages: { id: string }[] }[] };
    const bad = writes++ < (opts.badWrites ?? 0);
    const said = body.sources.slice(0, 3).map((s, i) => ({
      text: `Finding ${i + 1} from the sources.`, passageIds: bad || (opts.cutOffReAsk && i === 2) ? [] : [s.passages[0]!.id],
    }));
    // The writer's report shape: a headline, the answer, a key-studies table, evidence, safety, limits.
    return {
      json: {
        headline: said[0]!, answer: said.slice(1, 2), studies: [],
        evidence: [{ subheading: '', sentences: said.slice(2) }], safety: [], limits: [],
      },
    };
  });
  return Object.assign(m, { failures });
}
