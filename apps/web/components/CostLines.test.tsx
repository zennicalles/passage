import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { viewAt, type FakeTask } from '../fake-backend/timeline';
import { CostLines } from './CostLines';
import { ProgressSteps } from './ProgressSteps';

const task: FakeTask = { id: 't1', request: { question: 'Does drug X reduce outcome Y?' }, createdAtMs: 0 };
const TICK = 1000;
const text = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('cost lines', () => {
  it('a finished task lists each charge by name, and the lines add up to what it spent', () => {
    const done = viewAt(task, 10 * TICK, TICK);
    const lines = done.cost.lines!;
    const sum = lines.reduce((s, l) => s + l.usd, 0);
    expect(sum).toBeCloseTo(done.cost.spentUsd + done.cost.possiblyChargedUsd, 3);
    const out = text(<CostLines task={done} />);
    expect(out).toContain('Valyu search results, PubMed');
    expect(out).toContain('Model, writing');
    expect(out).toContain('Worker time (estimated)');
    expect(out).toContain('$0.75 per million');
    expect(out).toContain('$0.005 per result');
    expect(out).toContain('$0.0000253 per second');
    expect(out).toContain('Total');
    expect(out).not.toMatch(/undefined|NaN/);
    expect(out).toContain('1 result $0.003'); // one of a thing is singular
    expect(out).not.toMatch(/\b1 results\b/);
  });
  it('says so when a call cost more than the task set aside for it, and only then', () => {
    const done = viewAt(task, 10 * TICK, TICK);
    expect(renderToStaticMarkup(<CostLines task={done} />)).not.toContain('data-over-charge');
    const over = { ...done, cost: { ...done.cost, overChargeUsd: 0.0123 } };
    expect(text(<CostLines task={over} />)).toContain('Calls cost $0.012 more than the task had set aside for them. That is included in the total above, and the task stopped any optional spending after the first.');
  });
  it('a running task shows no line-by-line cost', () => {
    expect(renderToStaticMarkup(<CostLines task={viewAt(task, 3 * TICK, TICK)} />)).toBe('');
  });
});

describe('search progress', () => {
  it('shows searches done out of searches planned while running, and nothing once the plan is missing', () => {
    expect(text(<ProgressSteps task={viewAt(task, 3.5 * TICK, TICK)} />)).toMatch(/\d+ (of \d+ )?search(es)? done/);
    expect(text(<ProgressSteps task={viewAt(task, 1.5 * TICK, TICK)} />)).not.toContain('searches done');
  });
});

describe('a worker crash', () => {
  it('finishes the task, and the call lost in the crash is a possibly-charged line included in the total', () => {
    const crashed = viewAt({ ...task, request: { ...task.request, options: { simulateFailure: 'worker_crash' } } }, 10 * TICK, TICK);
    expect(crashed.status).toBe('completed');
    expect(crashed.cost.possiblyChargedUsd).toBeGreaterThan(0);
    const sum = crashed.cost.lines!.reduce((s, l) => s + l.usd, 0);
    expect(sum).toBeCloseTo(crashed.cost.spentUsd + crashed.cost.possiblyChargedUsd, 3);
    expect(text(<CostLines task={crashed} />)).toContain('Calls that may have been charged (outcome unknown), counted at most');
  });
});
