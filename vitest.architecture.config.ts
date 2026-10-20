import { defineConfig } from 'vitest/config';

// Root-level architecture/smoke tests. Package tests run via `pnpm -r test`.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
});
