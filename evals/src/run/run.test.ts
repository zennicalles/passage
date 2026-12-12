// A run recorded through the caches can be replayed with no live clients at $0 and gives the same results, and
// rescore rebuilds the same retrieval.json from the saved files every time.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

// Slowest evals tests take up to 1.5 s alone; a busy PC can make that several times longer. The 5 s default
// would make the deploy gate depend on machine speed, so this file allows 60 s (a hang still fails).
vi.setConfig({ testTimeout: 60_000 });
import { EvalsSite } from '../site.ts';
import placeholder from '../../site/evals.json' with { type: 'json' };
import { runQuestionArms, type QuestionArms } from '../retrieval/arms.ts';
import { q2, q2Model, savedValyu } from '../testing/q2.ts';
import { rescore } from './rescore.ts';
import { openRun, readRepeats } from './run-folder.ts';

const runs = mkdtempSync(join(tmpdir(), 'evals-runs-'));
afterAll(() => rmSync(runs, { recursive: true, force: true }));

/** Timings differ between a run and its replay; everything else must match. */
const withoutTime = (r: QuestionArms) =>
  JSON.parse(JSON.stringify(r, (k, v) => (k === 'secs' ? undefined : v))) as unknown;

describe('a recorded run', () => {
  it('replays from its private cache with no live clients, spends nothing, and gives the same results', async () => {
    const live = { valyu: savedValyu(), model: q2Model() };
    const run = openRun(runs, 'test-run', live);
    const first = await runQuestionArms(q2, { valyu: run.valyu, model: run.model, unreachable: new Set() });
    expect(first.errors).toEqual({});
    run.saveQuestion(first, 0);
    run.saveRecord({ runId: 'test-run', commit: 'test', startedAt: 'test', promptHashes: {}, models: {}, capsUsd: { valyu: 5, model: 15 }, questionIds: ['Q2'], repeats: 1 });
    expect(run.valyu.misses).toBeGreaterThan(0);

    const replay = openRun(runs, 'test-run', null);
    const again = await runQuestionArms(q2, { valyu: replay.valyu, model: replay.model, unreachable: new Set() });
    expect(again.errors).toEqual({});
    expect(withoutTime(again)).toEqual(withoutTime(first));
    expect([replay.valyu.misses, replay.model.misses, replay.valyu.liveSpentUsd, replay.model.liveSpentUsd]).toEqual([0, 0, 0, 0]);
    expect(live.valyu.queries.length).toBe(run.valyu.misses); // the replay sent nothing to the live client

    const record = JSON.parse(readFileSync(join(run.dir, 'run.json'), 'utf8'));
    expect(record.spend.liveValyuUsd).toBeGreaterThan(0);
  });

  it('rescores to the same bytes every time, and the result fits the site schema', () => {
    const dir = join(runs, 'test-run');
    const a = rescore(dir, [q2], new Set());
    writeFileSync(join(dir, 'retrieval.json'), a);
    expect(rescore(dir, [q2], new Set())).toBe(readFileSync(join(dir, 'retrieval.json'), 'utf8'));
    expect(readRepeats(dir)).toHaveLength(1);
    expect(() => EvalsSite.parse({ ...placeholder, placeholder: false, retrieval: JSON.parse(a) })).not.toThrow();
  });
});
