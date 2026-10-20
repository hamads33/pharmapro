import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Node environment by default; React component tests opt into jsdom with a docblock.
export default defineConfig({
  plugins: [react()],
  test: {
    include: ['electron/**/*.test.ts', 'src/**/*.test.{ts,tsx}'],
  },
});
