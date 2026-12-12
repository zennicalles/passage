import { Timestamp } from '@google-cloud/firestore';
import { describe, expect, it } from 'vitest';
import { TaskView } from '@research-service/shared';
import { toSummary, toView, type TaskDoc } from './docs.ts';

const T0 = Date.UTC(2026, 11, 12, 12);

function doc(spentUsd: number, possiblyChargedUsd: number): TaskDoc {
  return {
    id: 't1', clientId: 'c', fingerprint: 'f', question: 'Does semaglutide reduce cardiovascular events?', options: {},
    status: 'running',
    createdAt: Timestamp.fromMillis(T0), startedAt: Timestamp.fromMillis(T0), 
    hardDeadlineAt: Timestamp.fromMillis(T0 + 30 * 60_000), day: '2026-12-12', version: 9,
    progress: { stage: 'searching', message: 'Searching', stepsDone: 9, searches: [] },
    budget: {
      capUsd: 0.4, spentUsd, possiblyChargedUsd, reservedUsd: 0, paidSteps: 9, maxSteps: 30,
      writerReserveUsd: 0.021, writerReserveLeftUsd: 0, writerStepsLeft: 0, computeReserveUsd: 0.0126,
    } as TaskDoc['budget'],
    costByKind: { valyuUsd: spentUsd / 2, modelUsd: spentUsd / 4, computeUsd: spentUsd / 4 },
    lease: { generation: 2, expiresAt: Timestamp.fromMillis(T0 + 240_000) }, activeMs: 60_000,
    limits: { capUsd: 0.4, maxSteps: 30, maxRuntimeMs: 480_000 },
  };
}

describe('the cost a task view shows', () => {
  it('adds up exactly as shown: costUsd is the shown spent plus the shown possibly charged, never a millionth off', () => {
    // Both parts round down by 0.4 of a millionth, but their sum rounds up: rounding the total separately would show
    // a cost one millionth above its own parts. A crash leaves a possibly-charged part, so this is a resumed task, here still running.
    const view = toView(doc(0.0700004, 0.0110004), undefined, T0 + 120_000);
    expect(view.costUsd).toBe(view.cost.spentUsd + view.cost.possiblyChargedUsd);
    expect(toSummary(doc(0.0700004, 0.0110004)).costUsd).toBe(view.costUsd);
    expect(TaskView.safeParse(view).error?.issues ?? []).toEqual([]);
  });

  it('adds up as shown for any split of spent and possibly charged', () => {
    let seed = 7;
    const next = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 0.2;
    for (let i = 0; i < 2_000; i++) {
      const view = toView(doc(next(), next()), undefined, T0 + 120_000);
      expect(Math.abs(view.costUsd - (view.cost.spentUsd + view.cost.possiblyChargedUsd))).toBeLessThan(1e-9);
    }
  });
});
