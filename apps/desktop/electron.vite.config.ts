import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import type { Plugin } from 'vite';

// Workspace packages are TypeScript source; bundle them instead of leaving runtime imports.
const bundledWorkspacePackages = [
  '@pharmapro/contracts',
  '@pharmapro/domain',
  '@pharmapro/licensing',
  '@pharmapro/ui',
];

/**
 * Content-Security-Policy for the renderer. Production allows only bundled code and assets and
 * no network access at all. Development additionally allows Vite's HMR client.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'pharmapro-csp',
    transformIndexHtml: {
      order: 'pre',
      handler(_html, ctx) {
        const dev = Boolean(ctx.server);
        const policy = [
          "default-src 'self'",
          dev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "img-src 'self' data:",
          "font-src 'self'",
          dev ? "connect-src 'self' ws://localhost:5173" : "connect-src 'none'",
          "object-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join('; ');
        return [
          {
            tag: 'meta',
            attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
            injectTo: 'head-prepend',
          },
        ];
      },
    },
  };
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: bundledWorkspacePackages })],
    build: {
      outDir: 'out/main',
      rollupOptions: { input: { index: resolve(__dirname, 'electron/main/index.ts') } },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: bundledWorkspacePackages })],
    build: {
      outDir: 'out/preload',
      rollupOptions: {
        input: { index: resolve(__dirname, 'electron/preload/index.ts') },
        // Sandboxed preloads must be CommonJS.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src'),
    plugins: [contentSecurityPolicy(), react(), tailwindcss()],
    server: { port: 5173, strictPort: true },
    build: {
      outDir: resolve(__dirname, 'out/renderer'),
      rollupOptions: { input: resolve(__dirname, 'src/index.html') },
    },
  },
});
