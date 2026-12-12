// Turns per-question arm results into the site's retrieval block.
//   Arm rates: found / total over the first repeat, with a Wilson range. Studies cluster within questions, so this
//   range is somewhat too narrow; the limits on the page say so.
//   Comparisons: per-question recall, averaged over repeats, paired by question; questions that expect no
//   studies, or where either arm failed, are left out of that pair.
//   Noise floor: the same arm's first two repeats compared the same way. A difference between two arms smaller
//   than this is what running the same arm twice already gives.
import type { EvalsSite } from '../site.ts';
type Arm = 'baseline' | 'off' | 'control' | 'on'; // the page's arms (site.ts Arm)
import type { Question } from '../questions/schema.ts';
import { mean, pairedCompare, wilson } from '../stats.ts';
import type { ArmName, QuestionArms } from './arms.ts';

type Retrieval = NonNullable<EvalsSite['retrieval']>;
const ARMS: Arm[] = ['baseline', 'off', 'control', 'on']; // the page's arms; the loop arm is compared in the run folder only
export const COMPARED: [Arm, Arm][] = [['baseline', 'off'], ['off', 'control'], ['off', 'on'], ['control', 'on']];

/** repeats[r] holds one QuestionArms per question for repeat r. */
export function summariseRetrieval(
  questions: Question[],
  repeats: QuestionArms[][],
  heldOut: Set<string>,
  noiseArm: Arm = 'off',
): Retrieval {
  const first = repeats[0] ?? [];
  const byId = new Map(questions.map((q) => [q.id, q]));

  const arms: Retrieval['arms'] = {};
  for (const arm of ARMS) {
    const scored = first.map((r) => r.arms[arm]).filter((s) => s !== undefined);
    if (!scored.length) continue;
    const found = scored.reduce((n, s) => n + s.found.length, 0);
    const total = scored.reduce((n, s) => n + s.total, 0);
    arms[arm] = {
      found, total, recall: total ? found / total : 0, range: wilson(found, total),
      meanCostUsd: mean(scored.map((s) => s.costUsd)), meanSecs: mean(scored.map((s) => s.secs)),
    };
  }

  // Per question and arm: recall averaged over the repeats where that arm ran.
  const recallOf = (id: string, arm: ArmName) => {
    const xs = repeats.map((rep) => rep.find((r) => r.question === id)?.arms[arm]).filter((s) => s && s.total > 0).map((s) => s!.recall);
    return xs.length ? mean(xs) : undefined;
  };
  const comparisons: Retrieval['comparisons'] = [];
  for (const [a, b] of COMPARED) {
    const pairs = first.map((r) => [recallOf(r.question, a), recallOf(r.question, b)]).filter(([x, y]) => x !== undefined && y !== undefined) as [number, number][];
    if (pairs.length < 2) continue;
    const c = pairedCompare(pairs.map((p) => p[0]), pairs.map((p) => p[1]));
    comparisons.push({ a, b, diff: c.diff, range: c.range, p: c.p, nQuestions: c.n, verdict: c.verdict });
  }

  let noiseFloor: Retrieval['noiseFloor'] = null;
  if (repeats.length >= 2) {
    const pairs = first.map((r) => [r.arms[noiseArm], repeats[1]!.find((x) => x.question === r.question)?.arms[noiseArm]] as const)
      .filter(([x, y]) => x && y && x.total > 0);
    if (pairs.length >= 2) {
      const c = pairedCompare(pairs.map(([x]) => x!.recall), pairs.map(([, y]) => y!.recall));
      noiseFloor = { arm: noiseArm, diff: c.diff, range: c.range };
    }
  }

  const perQuestion: Retrieval['perQuestion'] = first.map((r) => {
    const q = byId.get(r.question);
    const row: Retrieval['perQuestion'][number] = {
      id: r.question, kind: q?.kind ?? 'unknown', split: heldOut.has(r.question) ? 'heldOut' : 'dev', question: q?.question ?? '', arms: {},
    };
    for (const arm of ARMS) {
      const s = r.arms[arm];
      if (s) row.arms[arm] = { found: s.found.length, total: s.total, costUsd: s.costUsd, secs: s.secs };
    }
    return row;
  });

  const origins = first.flatMap((r) => r.onOrigins ?? []);
  const onOrigins = first.some((r) => r.onOrigins) ? {
    found: origins.length,
    plan: origins.filter((o) => o.origins.includes('plan')).length,
    followUp: origins.filter((o) => o.origins.includes('follow_up')).length,
    onlyOrdinary: origins.filter((o) => o.origins.length === 1 && o.origins[0] === 'ordinary').length,
  } : undefined;
  return { arms, noiseFloor, comparisons, perQuestion, foundOnlyByFollowUp: first.flatMap((r) => r.foundOnlyByFollowUp), ...(onOrigins ? { onOrigins } : {}) };
}
