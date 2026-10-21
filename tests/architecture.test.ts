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

  it('owner dashboard writes nothing but its own sign-in session (DASH-04, read-only)', () => {
    const files = sourceFiles(join(root, 'apps/admin-web/src')).filter(
      (f) => !/\.test\.tsx?$/.test(f),
    );
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      // Only the API client may set a method, and only GET/POST.
      if (!file.endsWith('lib/api.ts'))
        expect(src, file).not.toMatch(/method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i);
      expect(src, file).not.toMatch(/['"](PUT|PATCH|DELETE)['"]/);
      for (const m of src.matchAll(/apiPost(?:<[^>]*>)?\(\s*['"`]([^'"`]+)/g))
        expect(m[1], file).toMatch(/^\/owner\/v1\/auth\//);
    }
    // The cloud side offers the owner no write endpoint other than the session ones.
    const routes = readFileSync(join(root, 'apps/api/src/routes/owner.ts'), 'utf8');
    for (const m of routes.matchAll(
      /(?:\.|session)(post|put|patch|delete|Post)(?:<[^>]*>)?\(\s*['"`]([^'"`]+)/g,
    ))
      expect(m[2]).toMatch(/^\/owner\/v1\/auth\//);
    expect(routes).not.toMatch(/\.(put|patch|delete)\(/);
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
