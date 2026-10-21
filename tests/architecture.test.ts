import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { secureWebPreferences } from '../apps/desktop/electron/main/security';

const root = join(import.meta.dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === 'out' || name === 'dist') return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const importsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
    (m) => m[1] ?? '',
  );

describe('process isolation (PRD §8)', () => {
  it('renderer code never imports Electron or Node built-ins', () => {
    const offenders = sourceFiles(join(root, 'apps/desktop/src')).flatMap((file) =>
      importsOf(file)
        .filter(
          (spec) =>
            spec === 'electron' || spec.startsWith('node:') || spec === 'fs' || spec === 'path',
        )
        .map((spec) => `${relative(root, file)} -> ${spec}`),
    );
    expect(offenders).toEqual([]);
  });

  it('main process never imports renderer code', () => {
    const offenders = sourceFiles(join(root, 'apps/desktop/electron')).flatMap((file) =>
      importsOf(file)
        // Renderer code lives in apps/desktop/src (tests may import the cloud API's own src/).
        .filter((spec) => spec.includes('/src/') && !spec.includes('/api/src/'))
        .map((spec) => `${relative(root, file)} -> ${spec}`),
    );
    expect(offenders).toEqual([]);
  });

  it('the M0 fictional preview catalog is gone: checkout reads the real catalog over IPC', () => {
    const files = sourceFiles(join(root, 'apps/desktop/src'));
    expect(files.some((f) => f.endsWith('previewCatalog.ts'))).toBe(false);
    const checkout = readFileSync(
      join(root, 'apps/desktop/src/features/checkout/CheckoutPage.tsx'),
      'utf8',
    );
    expect(checkout).toContain("call('checkoutLookup'");
  });

  it('the renderer never writes SQL', () => {
    const offenders = sourceFiles(join(root, 'apps/desktop/src')).filter((file) =>
      /\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });

  it('BrowserWindow preferences keep the renderer locked down', () => {
    expect(secureWebPreferences('/preload.cjs')).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
    });
  });

  it('owner dashboard has no write calls to the API (DASH-04, read-only)', () => {
    const offenders = sourceFiles(join(root, 'apps/admin-web/src')).filter((file) =>
      /method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i.test(readFileSync(file, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});

describe('money and units rules (PRD invariant 8)', () => {
  it('SQL migrations do not declare REAL/FLOAT money or quantity columns', () => {
    const dirs = ['database/sqlite/migrations', 'database/postgres/migrations'];
    for (const dir of dirs) {
      for (const file of readdirSync(join(root, dir))) {
        const sql = readFileSync(join(root, dir, file), 'utf8');
        expect(sql, `${dir}/${file}`).not.toMatch(/\b(REAL|FLOAT|DOUBLE)\b/i);
      }
    }
  });
});
