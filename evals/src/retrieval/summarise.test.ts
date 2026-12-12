import { describe, expect, it } from 'vitest';
import { EvalsSite } from '../site.ts';
import placeholder from '../../site/evals.json' with { type: 'json' };
import type { Question } from '../questions/schema.ts';
import type { ArmScore, QuestionArms } from './arms.ts';
import { summariseRetrieval } from './summarise.ts';

const score = (found: number, total: number, costUsd = 0.05): ArmScore => ({
  found: Array.from({ length: found }, (_, i) => `s${i}`), missed: [], total, recall: total ? found / total : NaN, costUsd, secs: 10,
});
const qs = Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, kind: 'landmark', question: `question ${i}`, expected: [] }) as unknown as Question);
const run = (offFound: number[], onFound: number[]): QuestionArms[] =>
  qs.map((q, i) => ({ question: q.id, arms: { off: score(offFound[i]!, 2), on: score(onFound[i]!, 2, 0.08) }, foundOnlyByFollowUp: [], errors: {} }));

describe('summariseRetrieval', () => {
  const r = summariseRetrieval(qs, [run([0, 0, 1, 1, 0, 1, 0, 2], [1, 2, 2, 2, 1, 2, 1, 2]), run([0, 1, 1, 1, 0, 1, 0, 2], [1, 2, 2, 2, 1, 2, 1, 2])], new Set(['q7']));

  it('pools found / total per arm with a Wilson range', () => {
    expect(r.arms.off).toMatchObject({ found: 5, total: 16, recall: 5 / 16 });
    expect(r.arms.on).toMatchObject({ found: 13, total: 16 });
    expect(r.arms.on!.meanCostUsd).toBeCloseTo(0.08, 10);
  });
  it('compares arms paired by question, averaging the repeats', () => {
    const c = r.comparisons.find((x) => x.a === 'off' && x.b === 'on')!;
    expect(c.nQuestions).toBe(8);
    expect(c.verdict).toBe('b_higher'); // 7 of 8 questions up, none down
  });
  it('measures the noise floor from two repeats of the same arm', () => {
    expect(r.noiseFloor!.arm).toBe('off');
    expect(r.noiseFloor!.diff).toBeCloseTo(0.5 / 8, 10); // one question moved by one of two studies
  });
  it('marks held-out questions and produces data the site schema accepts', () => {
    expect(r.perQuestion.find((x) => x.id === 'q7')!.split).toBe('heldOut');
    expect(() => EvalsSite.parse({ ...placeholder, placeholder: false, retrieval: r })).not.toThrow();
  });
  it('leaves the noise floor null with one repeat', () => {
    expect(summariseRetrieval(qs, [run([0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0])], new Set()).noiseFloor).toBeNull();
  });
});
