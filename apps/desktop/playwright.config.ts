import { defineConfig } from '@playwright/test';

// Launches the built Electron app (out/) — run `electron-vite build` first (test:e2e does).
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  outputDir: './test-results',
});
