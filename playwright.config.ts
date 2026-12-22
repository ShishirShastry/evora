import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.EVORA_E2E_PORT) || 5179;
/** The collaboration server the tests use: its own port and an empty database each run. */
const SERVER_PORT = PORT + 3618;
/** Another Chromium-based browser instead of Edge, by its path (`npm run verify` sets it where Edge is missing). */
const BROWSER = process.env.EVORA_E2E_BROWSER;
/** What several runs at once (`npm run verify`) must not share. */
const OUTPUT = process.env.EVORA_E2E_PORT ? `test-results/${PORT}` : 'test-results';

/**
 * Acceptance tests run against the real application in the Microsoft Edge that
 * ships with Windows, so no browser download is needed. The dev server is
 * started with the same Node binary that runs Playwright, so it works whether
 * or not Node is on PATH.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  // On CI a test that fails is run once more. One that then passes is listed
  // as flaky in the log instead of failing the run; one that fails again
  // leaves a trace of its second try in the uploaded report.
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  outputDir: OUTPUT,
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...(BROWSER ? { launchOptions: { executablePath: BROWSER, args: process.getuid?.() === 0 ? ['--no-sandbox'] : [] } } : { channel: 'msedge' }),
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    trace: process.env.CI ? 'on-first-retry' : 'off',
  },
  webServer: [
    {
      command: `"${process.execPath}" server/main.ts --port ${SERVER_PORT} --data ${OUTPUT}/evora-server --fresh`,
      url: `http://localhost:${SERVER_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `"${process.execPath}" node_modules/vite/bin/vite.js --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.EVORA_E2E_PORT,
      timeout: 180_000,
      env: { EVORA_SERVER: `http://localhost:${SERVER_PORT}` },
    },
  ],
});
