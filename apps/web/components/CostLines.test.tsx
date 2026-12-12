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
    expect(text(<CostLines task={crashed} />)).toContain('Calls whose outcome is unknown, counted at most');
  });
});
