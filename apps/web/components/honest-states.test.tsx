// What the page says about a task must match what the task is.
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskView } from '@research-service/shared';
import { describe, expect, it } from 'vitest';
import { PARTIAL_NOTE, viewAt } from '../fake-backend/timeline.ts';
import { REPORT } from '../fake-backend/fixtures.ts';
import { CodeChecks } from './CodeChecks';
import { StatusBadge } from './StatusBadge';

const text = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ');

describe('honest states', () => {
  it('a report that stopped early is never labelled plainly "Completed"', () => {
    expect(text(<StatusBadge status="completed" outcome="complete_partial" />)).toContain('Completed, stopped early');
    expect(text(<StatusBadge status="completed" outcome="complete" />).trim()).toBe('Completed');
  });

  it("the fake's stopped-early task is valid and carries the note", () => {
    const view = viewAt({ id: 'p', createdAtMs: 0, partial: true, request: { question: 'Does drug X work at all here?' } }, 1e12, 1);
    expect(TaskView.parse(view)).toMatchObject({ status: 'completed', outcome: 'complete_partial', report: { note: PARTIAL_NOTE } });
  });

  it('the code checks say what they do not prove', () => {
    expect(text(<CodeChecks report={REPORT} onPassage={() => {}} />)).toContain('not proof that the passage supports the sentence');
  });
});
