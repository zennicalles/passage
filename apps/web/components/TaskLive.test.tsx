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

describe('a title in TeX reads the same everywhere on the page', () => {
  const lk99 = reports.find((t) => t.report!.markdown.includes('Pb$_{10-x}$'));
  it('the saved LK-99 report has TeX titles in its Sources list, and the page shows none of them raw', () => {
    expect(lk99).toBeDefined();
    const shown = renderToStaticMarkup(<TaskLive initial={lk99!} />).replace(/<[^>]+>/g, ' ');
    expect(shown).not.toMatch(/\$_\{|\$_[a-z0-9]/);
    expect(shown).toContain('Pb₁₀₋ₓCuₓ(PO₄)₆O');
    expect(lk99!.report!.markdown).toContain('Pb$_{10-x}$Cu$_x$'); // the report itself, as returned and copied, is untouched
  });
});
