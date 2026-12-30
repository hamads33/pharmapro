import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The Windows installer identity is PERMANENT (docs/WINDOWS_INSTALLER_IDENTITY.md). If any of
 * these change, Windows treats the next build as a different program: a second entry in Apps &
 * Features, a second shortcut and an empty data folder next to the pharmacy's real one.
 * Changing a value here requires an explicit migration plan, not a test update.
 */
const root = join(__dirname, '../..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const value = (yml: string, key: string) =>
  yml.match(new RegExp(`^\\s*${key}:\\s*(.+?)\\s*(#.*)?$`, 'm'))?.[1]?.replace(/^['"]|['"]$/g, '');

describe('Windows installer identity never changes', () => {
  it('production edition', () => {
    const y = read('electron-builder.yml');
    expect(value(y, 'appId')).toBe('pk.pharmapro.pos');
    expect(value(y, 'productName')).toBe('PharmaPro POS');
    expect(value(y, 'guid')).toBe('5eb4de3b-9a3c-5a8d-9166-d66654701095');
    expect(value(y, 'perMachine')).toBe('false');
    expect(value(y, 'deleteAppDataOnUninstall')).toBe('false');
    expect(value(y, 'shortcutName')).toBe('Behtreen POS');
    expect(value(y, 'uninstallDisplayName')).toBe('Behtreen POS ${version}');
    expect(value(y, 'artifactName')).toBe('PharmaPro-POS-Setup-${version}-${arch}.${ext}');
    expect(value(y, 'signExecutable')).toBe('false');
    expect(read('assets/display-name.nsh')).not.toContain('/redef PRODUCT_FILENAME');
    const pkg = JSON.parse(read('package.json')) as { productName: string };
    expect(pkg.productName).toBe('PharmaPro POS');
  });

  it('test-data edition is a separate, permanent identity that never replaces production', () => {
    const y = read('electron-builder.test-data.yml');
    expect(value(y, 'appId')).toBe('pk.pharmapro.pos.testdata');
    expect(value(y, 'guid')).toBe('897de84c-1292-5d01-9801-7a9e58a305a1');
    expect(value(y, 'productName')).toBe('PharmaPro POS Test Data');
  });

  it('the data folder (%APPDATA%\\PharmaPro POS) is fixed and not tied to branding', () => {
    const main = read('electron/main/index.ts');
    const practice = read('electron-builder.practice.yml');
    expect(value(practice, 'productName')).toBe('PharmaPro Practice');
    expect(value(practice, 'appId')).toBe('pk.pharmapro.pos.practice');
    expect(value(practice, 'guid')).toBe('3eb2ec38-8c30-42a0-8956-252a5b46e33a');
    expect(main.replace(/\s+/g, ' ')).toContain(
      "const APP_NAME = IS_TEST_DATA_EDITION ? 'PharmaPro POS Test Data' " +
        ": app.isPackaged && app.getName() === 'PharmaPro Practice' " +
        "? 'PharmaPro Practice' : 'PharmaPro POS';",
    );
    expect(main).toContain("join(app.getPath('appData'), APP_NAME)");
    expect(main).toMatch(/app\.setPath\(\s*'userData'/);
    // Only one PharmaPro process may write the database.
    expect(main).toContain('app.requestSingleInstanceLock()');
  });
});
