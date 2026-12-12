/* eslint-disable no-console -- a command-line script: its printed lines are file names and counts */
// For the writer's item-25 replay: each tuning question's named studies rebuilt under the current rule (own reports
// in sourceIds, related sources in relatedSourceIds), from the saved evidence and nothing else, the same way the
// pipeline builds them. Writes <out>/<evidence folder>.json.
// Run from packages/research:  node --conditions=source experiments/runs/e22/named-studies.ts <out dir>
import { commitGuard } from '../../../../../scripts/commit-guard.mjs';
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SearchRecord, Source } from '@research-service/shared';
import { namedStudyTrail, type GapCheck, type Plan } from '../../../src/pipeline.ts';

const { label: commit } = commitGuard({ paths: ['packages/research/src', 'packages/research/scripts', 'packages/research/fixtures', 'packages/shared/src', 'packages/providers/src', 'package.json', 'pnpm-lock.yaml', 'packages/research/package.json', 'packages/research/experiments/runs/e22/named-studies.ts'], ignore: ['packages/research/experiments/runs/e22'] });

// The saved runs are data, gitignored: read from the checkout named by DATA_ROOT (an app/ folder), else this one.
const root = process.env.DATA_ROOT ? process.env.DATA_ROOT.replace(/[\\/]*$/, '/') : fileURLToPath(new URL('../../../../../', import.meta.url));
const out = process.argv[2];
if (!out) throw new Error('usage: named-studies.ts <out dir>');
mkdirSync(out, { recursive: true });
for (const f of globSync('evals/runs/tuning-on-1/.private/evidence/*/ledger.json', { cwd: root }).sort()) {
  const run = JSON.parse(readFileSync(root + f, 'utf8')) as { plan: Plan; searches: SearchRecord[]; gapCheck?: GapCheck; selection: { sources: Source[] } };
  const round1 = run.searches.filter((s) => s.round === 1);
  const trail = namedStudyTrail({
    studies: (run.plan.studies ?? []).map((st) => ({
      name: st.name,
      ...(st.title ? { title: st.title } : {}),
      searchIds: run.plan.searches.flatMap((s, i) => (s.study?.name === st.name && round1[i] ? [round1[i]!.id] : [])),
    })),
    ...(run.gapCheck ? { gapCheck: run.gapCheck } : {}),
    searches: run.searches,
    sources: run.selection.sources,
  });
  const name = basename(dirname(f));
  writeFileSync(join(out, `${name}.json`), JSON.stringify({ commit, namedStudies: trail }, null, 1) + '\n');
  console.log(`${name}: ${trail.length} named studies, ${trail.filter((n) => n.sourceIds.length).length} found, ${trail.reduce((k, n) => k + (n.relatedSourceIds?.length ?? 0), 0)} related`);
}
