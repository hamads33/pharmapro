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
    const dirs = [
      'database/sqlite/migrations',
      'database/postgres/migrations',
      'database/license/migrations',
    ];
    for (const dir of dirs) {
      for (const file of readdirSync(join(root, dir))) {
        const sql = readFileSync(join(root, dir, file), 'utf8');
        expect(sql, `${dir}/${file}`).not.toMatch(/\b(REAL|FLOAT|DOUBLE)\b/i);
      }
    }
  });
});

describe('M5 licensing boundaries', () => {
  const desktop = [
    ...sourceFiles(join(root, 'apps/desktop/electron')),
    ...sourceFiles(join(root, 'apps/desktop/src')),
  ].filter((f) => !/\.test\.tsx?$/.test(f) && !f.includes('/review/'));

  it('the desktop app never signs licences and contains no private signing key', () => {
    for (const file of desktop) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/\bsignLicense\b/);
      expect(src, file).not.toMatch(/BEGIN (ED25519 )?PRIVATE KEY/);
      expect(
        importsOf(file).filter((s) => s.includes('license-server')),
        file,
      ).toEqual([]);
    }
  });

  it('no private key file or PEM block is committed anywhere in the repository sources', () => {
    const all = ['apps', 'packages', 'database', 'deploy', 'scripts'].flatMap((d) =>
      sourceFiles(join(root, d)),
    );
    for (const file of all.filter((f) => !/\.test\.tsx?$/.test(f)))
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
  });

  it('licensing is separate from the pharmacy cloud API and its database', () => {
    for (const file of sourceFiles(join(root, 'apps/api/src')))
      expect(
        importsOf(file).filter((s) => /licen[cs]/.test(s)),
        file,
      ).toEqual([]);
    for (const file of sourceFiles(join(root, 'apps/license-server/src')))
      expect(
        importsOf(file).filter((s) => s.includes('/api/src') || s.includes('desktop')),
        file,
      ).toEqual([]);
    const sql = readdirSync(join(root, 'database/license/migrations')).map((f) =>
      readFileSync(join(root, 'database/license/migrations', f), 'utf8'),
    );
    expect(sql.join('\n')).not.toMatch(/CREATE TABLE (sales|stock_|payments|store_|sync_)/i);
  });

  it('an installed build takes its licensing policy only from build-time constants', () => {
    const index = readFileSync(join(root, 'apps/desktop/electron/main/index.ts'), 'utf8');
    const fn = index.slice(
      index.indexOf('function licensingConfig'),
      index.indexOf('function licensingConfig') + 1200,
    );
    expect(fn).toMatch(
      /if \(app\.isPackaged\)\s*return \{\s*mode: LICENSE_ENFORCEMENT,\s*trustedKeys: PRODUCTION_TRUSTED_KEYS,\s*serverUrl: LICENSE_SERVER_URL,\s*allowInsecureHttp: false/,
    );
  });

  it('the licensing gate guards only first-time setup, new sales and new purchases', () => {
    const calls = desktop.flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/assertCommercialUse\(/g)].map(() => file),
    );
    // One definition plus exactly three call sites, all in the IPC handlers.
    const handlers = readFileSync(join(root, 'apps/desktop/electron/main/handlers.ts'), 'utf8');
    expect(calls.filter((f) => f.endsWith('handlers.ts'))).toHaveLength(3);
    // M6B: the branch engine gates the same thing for LAN counters: new sales, once.
    const engine = readFileSync(
      join(root, 'apps/desktop/electron/main/lan/engine-server.ts'),
      'utf8',
    );
    expect(engine.match(/assertCommercialUse\(/g)).toHaveLength(1);
    expect(engine).toMatch(/case 'completeSale'[\s\S]{0,300}assertCommercialUse\('a new sale'\)/);
    expect(
      calls.filter(
        (f) =>
          !f.endsWith('handlers.ts') &&
          !f.endsWith('license-service.ts') &&
          !f.endsWith(join('lan', 'engine-server.ts')),
      ),
    ).toEqual([]);
    // Split the handler map into its top-level entries (`    name: ...`) and find the gated ones.
    const parts = handlers.split(/\n {4}(\w+):/);
    const gated = parts.flatMap((p, k) =>
      k % 2 === 1 && parts[k + 1]?.includes('assertCommercialUse(') ? [p] : [],
    );
    expect(gated.sort()).toEqual(['completeSale', 'postPurchase', 'setupFirstAdmin']);
  });

  it('licensing reads no environment, settings or SQLite flag; installed builds require activation', () => {
    const dirFiles = sourceFiles(
      join(root, 'apps/desktop/electron/main/services/licensing'),
    ).filter((f) => !/\.test\.ts$/.test(f));
    for (const file of dirFiles) {
      const src = readFileSync(file, 'utf8');
      expect(src, file).not.toMatch(/process\.env|app_meta|settings|\.prepare\(/);
    }
    // Changing this is a reviewed release decision (docs/CURRENT_HANDOVER.md), not a toggle.
    const policy = readFileSync(
      join(root, 'apps/desktop/electron/main/services/licensing/policy.ts'),
      'utf8',
    );
    expect(policy).toMatch(
      /export const LICENSE_ENFORCEMENT: 'enforce' \| 'advisory' = 'enforce';/,
    );
  });
});

describe('test-data installer is separate from the real one', () => {
  it('only the test-data builder config ships the DRAP catalogue, under its own app id and name', () => {
    const normal = readFileSync(join(root, 'apps/desktop/electron-builder.yml'), 'utf8');
    // The normal installer ships the DRAP list only as a read-only reference, never at the
    // test-data path that makes an installation import it.
    expect(normal).not.toMatch(/to:\s*test-data\//);
    expect(normal).toMatch(/to: reference\/drap-medicines\.json/);
    const test = readFileSync(join(root, 'apps/desktop/electron-builder.test-data.yml'), 'utf8');
    expect(test).toMatch(/appId: pk\.pharmapro\.pos\.testdata/);
    expect(test).toMatch(/productName: PharmaPro POS Test Data/);
    // The app switches to a separate data folder whenever the catalogue is shipped.
    const index = readFileSync(join(root, 'apps/desktop/electron/main/index.ts'), 'utf8');
    expect(index.replace(/\s+/g, ' ')).toContain(
      "const APP_NAME = IS_TEST_DATA_EDITION ? 'PharmaPro POS Test Data' : app.isPackaged && app.getName() === 'PharmaPro Practice' ? 'PharmaPro Practice' : 'PharmaPro POS';",
    );
  });

  it('ships the compiled catalogue and manifest without review inputs', () => {
    const normal = readFileSync(join(root, 'apps/desktop/electron-builder.yml'), 'utf8');
    expect(normal).toMatch(/to: reference\/catalogue\.sqlite\s*$/m);
    expect(normal).toContain('to: reference/catalogue.sqlite.manifest.json');
    expect(normal).not.toMatch(/REVIEW_ONLY|priority_review\.csv|manufacturer_conflicts\.csv/i);
  });
});
