import type { ModelRequest } from '@research-service/shared';
import type { WriterOutput } from '../write.ts';

/**
 * A scripted writer answer in the writer's shape: the headline cites the first source's first passage, the answer the
 * second's, and one evidence paragraph the third's and fourth's. No numbers, no table. `uncited` leaves the headline
 * without a citation.
 */
export function scriptedWriterAnswer(request: ModelRequest, opts: { uncited?: boolean } = {}): WriterOutput {
  const body = JSON.parse(request.prompt) as { sources: { id: string; passages: { id: string }[] }[] };
  const said = body.sources.slice(0, 4).map((s) => ({ text: `Source ${s.id} reports on the question.`, passageIds: [s.passages[0]!.id] }));
  return {
    headline: { ...said[0]!, passageIds: opts.uncited ? [] : said[0]!.passageIds },
    answer: said.slice(1, 2),
    studies: [],
    evidence: [{ subheading: '', sentences: said.slice(2) }],
    safety: [],
    limits: [],
  };
}
