// The arms end to end on real saved Valyu responses (the research package's committed Q2 fixtures), with a scripted model.
// Costs nothing; checks the arms' wiring, not the model's judgement.
import { describe, expect, it, vi } from 'vitest';

// Slowest evals tests take up to 1.5 s alone; a busy PC can make that several times longer. The 5 s default
// would make the deploy gate depend on machine speed, so this file allows 60 s (a hang still fails).
vi.setConfig({ testTimeout: 60_000 });
import { planned, q2, q2Model as model, savedValyu } from '../testing/q2.ts';
import { runQuestionArms } from './arms.ts';

describe('runQuestionArms on saved Q2 responses', () => {
  it('runs every arm whole, proves each sent its change, and credits found studies to the search that brought them', async () => {
    const valyu = savedValyu();
    const r = await runQuestionArms(q2, { valyu, model: model(), unreachable: new Set() });
    expect(r.errors).toEqual({});
    const off = r.arms.off!, on = r.arms.on!, control = r.arms.control!;
    expect(r.arms.baseline!.found).toEqual([]); // the question as typed is not a saved query: the fake returns nothing
    // The research round's own count on these responses: 2 of 4 after round 1, 4 of 4 after the follow-ups.
    expect([off.found.length, on.found.length]).toEqual([2, 4]);
    // The proof each arm sent its change: named-study searches only in "on"; extra ordinary searches in "control".
    expect(off.requests!.some((x) => x.named || x.extra)).toBe(false);
    expect(on.requests!.some((x) => x.named)).toBe(true);
    expect(control.requests!.some((x) => x.named)).toBe(false);
    expect(control.requests!.some((x) => x.extra)).toBe(true);
    // Each arm ran its own round 1: the first planned query went out once per pipeline arm (the fake has no cache).
    expect(valyu.queries.filter((q) => q === planned[0]!.query)).toHaveLength(3);
    for (const f of r.foundOnlyByFollowUp) {
      expect(off.found).not.toContain(f.study);
      expect(f.namedIn).toContain(f.searchedFor);
    }
    // The two EMPEROR trials came in through the follow-up step's named searches.
    const viaFollowUp = r.onOrigins!.filter((o) => o.origins.includes('follow_up')).map((o) => o.study).sort();
    expect(viaFollowUp).toEqual(['EMPEROR-Preserved', 'EMPEROR-Reduced']);
    expect(r.onOrigins!.map((o) => o.study).sort()).toEqual([...on.found].sort());
    expect(r.promptHashes).toBeDefined();
  });
});
