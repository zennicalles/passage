import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TaskView } from '@/lib/contract';
import { liveExampleFiles } from '../fake-backend/live-examples';
import { TaskLive } from './TaskLive';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

const reports = (liveExampleFiles() as TaskView[]).filter((t) => t.status === 'completed' && t.report && t.outcome !== 'no_evidence');

describe('task page as first sent, before any script runs', () => {
  it.each(reports.map((t) => [t.id, t] as const))('%s: the open passage\'s "Cited N times" matches its citations on the page', (_id, task) => {
    const html = renderToStaticMarkup(<TaskLive initial={task} />);
    const panel = /Evidence <span[^>]*>(P\d+)<\/span>[\s\S]*?Cited (\d+) times?/.exec(html);
    expect(panel).not.toBeNull();
    const [, id, said] = panel!;
    const onPage = html.match(new RegExp(`class="citation" data-passage="${id}"`, 'g'))?.length ?? 0;
    expect(onPage).toBeGreaterThan(0);
    expect(Number(said)).toBe(onPage);
  });
});
