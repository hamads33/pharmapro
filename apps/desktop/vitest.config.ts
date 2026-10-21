import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Node environment by default; React component tests opt into jsdom with a docblock.
export default defineConfig({
  plugins: [react()],
  test: {
    include: ['electron/**/*.test.ts', 'src/**/*.test.{ts,tsx}'],
    // Several tests derive real scrypt keys (production cost) or start child processes; slower
    // machines such as the Windows CI runner need more than the 5 s default.
    testTimeout: 30_000,
  },
});
