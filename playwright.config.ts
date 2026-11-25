import { defineConfig, devices } from '@playwright/test';

// PW_PORT lets the suite run beside another local server that already holds the default port.
const PORT = Number(process.env.PW_PORT || 8815);

export default defineConfig({
  testDir: './test/browser',
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'line',
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chromium', reducedMotion: 'reduce' } },
    { name: 'mobile', use: { ...devices['iPhone 13'], browserName: 'chromium', channel: 'chromium', reducedMotion: 'reduce' } },
  ],
  webServer: {
    command: `npx wrangler d1 migrations apply kulfa --local --persist-to .playwright-d1 && npx wrangler dev --port ${PORT} --persist-to .playwright-d1 --var LLM_CHAIN:none --var VISION_CHAIN:none`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
