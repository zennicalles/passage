import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Web tests: unit tests next to the code, plus the fake backend's own tests. Playwright tests live in e2e/.
export default defineConfig({
  resolve: {
    conditions: ['source', 'node', 'import', 'default'],
    alias: [
      { find: /^@\//, replacement: `${fileURLToPath(new URL('.', import.meta.url))}/` },
      // 'server-only' throws outside Next's server build; in unit tests it is an empty module.
      { find: /^server-only$/, replacement: fileURLToPath(new URL('./tests/empty-module.ts', import.meta.url)) },
    ],
  },
  ssr: { resolve: { conditions: ['source', 'node', 'import', 'default'] } },
  test: {
    include: ['**/*.test.ts', '**/*.test.tsx'],
    exclude: ['node_modules/**', '.next/**', 'e2e/**'],
    maxWorkers: 4,
  },
});
