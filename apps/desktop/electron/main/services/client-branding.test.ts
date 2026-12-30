import { expect, it } from 'vitest';
import { makeBackend } from '../test/fixtures';
import { AuthService } from './auth';

it('applies both client logos and the pharmacy name during first admin setup', async () => {
  const t = makeBackend();
  const branding = {
    name: 'Sample Pharmacy',
    reportLogo: 'data:image/png;base64,YQ==',
    receiptLogo: 'data:image/png;base64,Yg==',
  };
  const auth = new AuthService(t.db, {
    now: () => new Date('2026-10-21T05:00:00Z'),
    scrypt: { N: 1024, r: 8, p: 1 },
    clientBranding: branding,
  });
  const admin = {
    username: 'owner',
    displayName: 'Owner',
    password: 'fixture-password',
    confirmPassword: 'fixture-password',
  };
  expect((await t.ok('getBranding')).logo).toBeNull();
  await auth.setupFirstAdmin(admin);
  expect(t.db.prepare('SELECT name FROM pharmacy_profile WHERE id = 1').get()).toMatchObject({
    name: branding.name,
  });
  expect(await t.ok('getBranding')).toMatchObject({
    appName: branding.name,
    logo: branding.reportLogo,
  });
  await expect(auth.setupFirstAdmin(admin)).rejects.toThrow(/administrator already exists/);
  const row = t.db.prepare('SELECT receipt_design FROM printer_settings WHERE id = 1').get();
  expect(JSON.parse(String(row?.receipt_design))).toEqual({
    showLogo: true,
    receiptLogo: branding.receiptLogo,
  });
});
