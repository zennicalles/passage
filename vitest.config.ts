import { defineConfig } from 'vitest/config';

// `pnpm test` runs two projects: the workspace's tests (api, packages, evals) and the website's, under its own config.
// Workspace packages export `source` (their TypeScript) next to `default` (compiled dist).
// Tests resolve `source`, so no package has to be built before another package's tests run.
// Tests that need the Firestore emulator skip without one; the last line printed says how many and how to run them.
export default defineConfig({
  resolve: { conditions: ['source', 'node', 'import', 'default'] },
  ssr: { resolve: { conditions: ['source', 'node', 'import', 'default'] } },
  test: {
    projects: [
      { extends: true, test: { name: 'workspace', include: ['apps/*/src/**/*.test.ts', 'packages/*/src/**/*.test.ts', 'evals/**/*.test.ts'] } },
      'apps/web/vitest.config.ts',
    ],
    reporters: ['default', './scripts/skip-summary.ts'],
    maxWorkers: 4,
  },
});
