import { defineConfig, devices } from '@playwright/test';
import { liveExampleIds } from './fake-backend/live-examples.ts';

// Runs the real Next app (production build) against the fake backend. No cloud, no Valyu, no model.
const KEY = 'e2e-only-key';
const FAKE_PORT = 8799;
const WEB_PORT = 3100;

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  workers: 2,
  use: { baseURL: `http://127.0.0.1:${WEB_PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node --experimental-transform-types --no-warnings --conditions=source fake-backend/server.ts',
      port: FAKE_PORT,
      env: { BACKEND_API_KEY: KEY, FAKE_PORT: String(FAKE_PORT), FAKE_TICK_MS: '400' },
    },
    {
      command: `npx next build && npx next start --port ${WEB_PORT}`,
      port: WEB_PORT,
      timeout: 240_000,
      env: { BACKEND_URL: `http://127.0.0.1:${FAKE_PORT}`, BACKEND_API_KEY: KEY, NEXT_TELEMETRY_DISABLED: '1', SITE_GATE: 'off', EXAMPLE_TASK_IDS: liveExampleIds() },
    },
  ],
});
