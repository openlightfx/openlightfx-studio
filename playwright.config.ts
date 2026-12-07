import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

process.env.OLFX_OUTCOMES ??= path.join('test-results', 'outcomes-browser.jsonl');
const previewPort = process.env.OLFX_STUDIO_PREVIEW_PORT ?? '4173';
const previewUrl = `http://127.0.0.1:${previewPort}`;
const lab = process.env.OLFX_LAB === '1';

const browserUse = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1280, height: 720 },
  baseURL: lab ? process.env.OLFX_EMBY_URL : (process.env.OLFX_STUDIO_URL ?? previewUrl),
  actionTimeout: 4_000,
  navigationTimeout: 10_000,
};

export default defineConfig({
  testDir: 'e2e',
  outputDir: process.env.OLFX_LAB_OUTPUT_DIR ?? 'test-results/playwright',
  timeout: 45_000,
  expect: { timeout: 4_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: process.env.OLFX_LAB_REPORT_JSON ?? 'test-results/playwright.json' }],
  ],
  globalSetup: './tests/harness/reset-outcomes.ts',
  webServer: lab
    ? undefined
    : {
        command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${previewPort}`,
        url: previewUrl,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      },
  projects: [
    { name: 'chromium', testDir: 'e2e/browser', use: { ...browserUse, browserName: 'chromium' } },
    { name: 'firefox', testDir: 'e2e/browser', use: { ...browserUse, browserName: 'firefox' } },
    {
      name: 'fullstack',
      testDir: 'e2e/fullstack',
      testIgnore: '**/lab*.spec.ts',
      // One Emby, one preview session, one set of bulbs: run in file order so tests do not
      // stop or take over each other's preview or playback.
      fullyParallel: false,
      use: { ...browserUse, browserName: 'chromium' },
    },
    {
      name: 'fullstack-firefox',
      testDir: 'e2e/fullstack',
      testIgnore: '**/lab*.spec.ts',
      fullyParallel: false,
      use: { ...browserUse, browserName: 'firefox' },
    },
    {
      name: 'fullstack-lab',
      testDir: 'e2e/fullstack',
      testMatch: ['**/lab.spec.ts', '**/lab-five.spec.ts', '**/lab-j1-step4.spec.ts'],
      fullyParallel: false,
      use: { ...browserUse, browserName: 'chromium', trace: 'on', screenshot: 'only-on-failure' },
    },
    {
      name: 'fullstack-lab-scenario',
      testDir: 'e2e/fullstack',
      testMatch: ['**/lab-scenario.spec.ts', '**/lab-j1-step4.spec.ts'],
      fullyParallel: false,
      use: { ...browserUse, browserName: 'chromium', trace: 'on', screenshot: 'only-on-failure' },
    },
    {
      name: 'fullstack-lab-custom',
      testDir: process.env.OLFX_LAB_TEST_DIR ?? '.emby-stack/custom-tests',
      testMatch: '**/custom.spec.ts',
      testIgnore: '**/artifacts/**',
      fullyParallel: false,
      use: {
        ...browserUse,
        browserName: 'chromium',
        trace: { mode: 'on', sources: false },
        screenshot: 'only-on-failure',
      },
    },
    {
      name: 'realmedia',
      testDir: 'e2e/realmedia',
      use: { ...browserUse, browserName: 'firefox' },
    },
  ],
});
