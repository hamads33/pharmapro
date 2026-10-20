import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Playwright specs live in tests/ and are run by `test:e2e`, not vitest.
export default defineConfig({
  plugins: [react()],
  test: { include: ['src/**/*.test.{ts,tsx}'] },
});
