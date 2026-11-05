import { defineConfig, devices } from '@playwright/test';
const port = Number(process.env['PORTAL_TEST_PORT'] ?? 5175);

// Serves the production build against a real licensing server (started by the test itself on
// 127.0.0.1:4199 with a fresh PostgreSQL database; needs TEST_DATABASE_URL).
export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  workers: 1,
  reporter: [['list']],
  outputDir: './test-results',
  use: {
    baseURL: `http://localhost:${port}`,
    ...devices['Desktop Chrome'],
    launchOptions: process.env['PW_CHROMIUM_PATH']
      ? { executablePath: process.env['PW_CHROMIUM_PATH'] }
      : {},
  },
  webServer: {
    command: `pnpm preview --host 127.0.0.1 --port ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
