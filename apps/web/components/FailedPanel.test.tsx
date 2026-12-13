import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TaskView } from '@/lib/contract';
import { liveExampleFiles } from '../fake-backend/live-examples';
import { FailedPanel } from './FailedPanel';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

const failed = (liveExampleFiles() as TaskView[]).find((t) => t.status === 'failed' && t.error?.reason === 'provider_error')!;
const text = (task: TaskView) => renderToStaticMarkup(<FailedPanel task={task} />).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('failed panel', () => {
  it('a simulated fault says no real service failed, and does not name one', () => {
    const out = text(failed);
    expect(out).toContain('Failed: A service kept failing');
    expect(out).toContain('no real service failed');
  });

  it('a real failure names the service the stored error records', () => {
    const { simulated: _simulated, ...notSimulated } = failed;
    const real: TaskView = { ...notSimulated, error: { ...failed.error!, provider: 'valyu', message: 'Search kept failing after several tries.' } };
    const out = text(real);
    expect(out).toContain('Failed: Search (Valyu) kept failing');
    expect(out).not.toContain('no real service failed');
    expect(text({ ...real, error: { ...real.error!, provider: 'model' } })).toContain('Failed: The language model kept failing');
  });
});
