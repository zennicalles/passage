// The four arms end to end on real saved Valyu responses (the research package's committed Q2 fixtures), with a scripted model.
// Costs nothing; checks the arms' wiring, not the model's judgement.
import { describe, expect, it } from 'vitest';
import { planned, q2, q2Model as model, savedValyu } from '../testing/q2.ts';
import { runQuestionArms } from './arms.ts';

describe('runQuestionArms on saved Q2 responses', () => {
  it('on replays off round 1, follows the named trials, and reports what only the follow-up found', async () => {
    const valyu = savedValyu();
    const r = await runQuestionArms(q2, { valyu, model: model(), unreachable: new Set() });
    expect(r.errors).toEqual({});
    const off = r.arms.off!, on = r.arms.on!, control = r.arms.control!;
    // The research round's own count on these responses: 2 of 4 after round 1, 4 of 4 after the follow-ups.
    expect([off.found.length, on.found.length]).toEqual([2, 4]);
    expect(r.arms.baseline!.found).toEqual([]); // the question as typed is not a saved query: the fake returns nothing
    for (const s of off.found) expect(on.found).toContain(s); // replaying round 1 means on can only add
    for (const f of r.foundOnlyByFollowUp) {
      expect(off.found).not.toContain(f.study);
      expect(f.namedIn).toContain(f.searchedFor);
    }
    expect(r.foundOnlyByFollowUp.map((f) => f.study).sort()).toEqual(on.found.filter((s) => !off.found.includes(s)).sort());
    expect(on.costUsd).toBeGreaterThan(off.costUsd);
    expect(control.costUsd).toBeGreaterThan(off.costUsd);
    // Round 1 ran live once (off); on and control replayed it.
    expect(valyu.queries.filter((q) => q === planned[0]!.query)).toHaveLength(1);
    expect(r.promptHashes).toBeDefined();
  });
});
