// The finished examples the live site shows on its home page, saved as the API returned them (GET /tasks/{id}).
// The fake serves them by their own ids, and the preview and the browser tests show them on the home page.
// To refresh them, replace the files in examples/live/: nothing else names them.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const LIVE_EXAMPLES_DIR = fileURLToPath(new URL('./examples/live/', import.meta.url));

/** Home-page order: reports first, then "nothing found", then failures; within each, the order they were run. */
function rank(view: { status?: string; outcome?: string }): number {
  if (view.status === 'failed') return 2;
  return view.outcome === 'no_evidence' ? 1 : 0;
}

/** The raw saved views, in home-page order (the fake checks each against the shared schema when it loads them). */
export function liveExampleFiles(dir = LIVE_EXAMPLES_DIR): unknown[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { id: string; status?: string; outcome?: string; createdAt?: string })
    .sort((a, b) => rank(a) - rank(b) || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
}

/** Their ids, comma-separated, for EXAMPLE_TASK_IDS. */
export function liveExampleIds(dir = LIVE_EXAMPLES_DIR): string {
  return liveExampleFiles(dir).map((v) => (v as { id: string }).id).join(',');
}
