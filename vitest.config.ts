import { defineConfig } from 'vitest/config';

// Workspace packages export `source` (their TypeScript) next to `default` (compiled dist).
// Tests resolve `source`, so no package has to be built before another package's tests run.
export default defineConfig({
  resolve: { conditions: ['source', 'node', 'import', 'default'] },
  ssr: { resolve: { conditions: ['source', 'node', 'import', 'default'] } },
  test: {
    include: ['apps/*/src/**/*.test.ts', 'packages/*/src/**/*.test.ts', 'evals/**/*.test.ts'],
    maxWorkers: 4,
  },
});
