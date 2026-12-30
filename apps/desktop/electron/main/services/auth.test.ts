import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from './password';
import { makeBackend, signInAdmin } from '../test/fixtures';

describe('password hashing', () => {
  it('uses salted scrypt and verifies only the right password', async () => {
    const a = await hashPassword('s3cret-pass', { N: 1024, r: 8, p: 1 });
    const b = await hashPassword('s3cret-pass', { N: 1024, r: 8, p: 1 });
    expect(a).toMatch(/^scrypt\$1024\$8\$1\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword('s3cret-pass', a)).toBe(true);
    expect(await verifyPassword('S3cret-pass', a)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
});

describe('offline authentication (AUTH-01..03)', () => {
  it('requires first-run setup, then allows it only once', async () => {
    const t = makeBackend();
    expect(await t.ok('getAuthState')).toEqual({ needsSetup: true, session: null });
    await signInAdmin(t);
    expect(await t.ok('getAuthState')).toMatchObject({
      needsSetup: false,
      session: { username: 'owner', role: 'admin' },
    });
    const again = await t.call('setupFirstAdmin', {
      username: 'intruder',
      displayName: 'X',
      password: 'password1',
      confirmPassword: 'password1',
    });
    expect(again).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('never stores the password in clear text', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const row = t.db.prepare('SELECT password_hash FROM users').get() as { password_hash: string };
    expect(row.password_hash).not.toContain('correct horse');
  });

  it('validates new passwords and confirmation', async () => {
    const t = makeBackend();
    const r = await t.call('setupFirstAdmin', {
      username: 'ow',
      displayName: '',
      password: 'short',
      confirmPassword: 'other',
    });
    expect(r.ok).toBe(false);
    if (!r.ok)
      expect(Object.keys(r.error.fieldErrors ?? {}).sort()).toEqual([
        'confirmPassword',
        'displayName',
        'password',
        'username',
      ]);
  });

  it('signs in and out, with one generic message for bad credentials', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    await t.ok('signOut');
    expect((await t.ok('getAuthState')).session).toBeNull();
    const unknown = await t.call('signIn', { username: 'nobody', password: 'whatever1' });
    const wrong = await t.call('signIn', { username: 'owner', password: 'wrong-pass' });
    expect(unknown).toEqual(wrong);
    expect(await t.ok('signIn', { username: 'OWNER', password: 'correct horse' })).toMatchObject({
      username: 'owner',
    });
  });

  it('locks an account for a minute after 5 failed attempts', async () => {
    const t = makeBackend('2026-10-21T05:00:00Z');
    await signInAdmin(t);
    await t.ok('signOut');
    for (let i = 0; i < 5; i += 1)
      await t.call('signIn', { username: 'owner', password: 'nope-nope' });
    const locked = await t.call('signIn', { username: 'owner', password: 'correct horse' });
    expect(locked).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    t.setNow('2026-10-21T05:01:01Z');
    expect((await t.call('signIn', { username: 'owner', password: 'correct horse' })).ok).toBe(
      true,
    );
    const actions = (
      t.db.prepare('SELECT action FROM audit_log ORDER BY id').all() as { action: string }[]
    ).map((r) => r.action);
    expect(actions).toContain('auth.locked_out');
  });

  it('counts concurrent failed sign-ins towards the same lockout', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    await t.ok('signOut');
    await Promise.all(
      Array.from({ length: 8 }, () =>
        t.call('signIn', { username: 'owner', password: 'wrong-password' }),
      ),
    );
    expect(await t.call('signIn', { username: 'owner', password: 'correct horse' })).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
    expect((await t.ok('getAuthState')).session).toBeNull();
  });

  it('refuses a sign-in if the account is deactivated while its password is checked', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const cashier = await t.ok('createUser', {
      username: 'cash1',
      displayName: 'Cashier',
      role: 'cashier',
      password: 'cashier-pass',
      confirmPassword: 'cashier-pass',
    });
    const pending = t.call('signIn', { username: 'cash1', password: 'cashier-pass' });
    await t.ok('setUserActive', { userId: cashier.id, isActive: false });
    expect(await pending).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
  });

  it('a recovery phrase can succeed only once, including simultaneous submissions', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const { phrase } = await t.ok('createRecoveryPhrase');
    await t.ok('signOut');
    const input = {
      username: 'owner',
      phrase,
      password: 'recovered-password',
      confirmPassword: 'recovered-password',
    };
    const results = await Promise.all([
      t.call('recoverWithPhrase', input),
      t.call('recoverWithPhrase', input),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toMatchObject([
      { ok: false, error: { code: 'UNAUTHENTICATED' } },
    ]);
    expect(await t.call('signIn', { username: 'owner', password: input.password })).toMatchObject({
      ok: true,
    });
  });

  it('does not accept a password reset while an old-password sign-in is in progress', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const replacement = await hashPassword('replacement-password', { N: 1024, r: 8, p: 1 });
    await t.ok('signOut');
    const pending = t.call('signIn', { username: 'owner', password: 'correct horse' });
    t.db.prepare('UPDATE users SET password_hash = ? WHERE username = ?').run(replacement, 'owner');
    expect(await pending).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
    expect((await t.ok('getAuthState')).session).toBeNull();
    expect(
      await t.call('signIn', { username: 'owner', password: 'replacement-password' }),
    ).toMatchObject({ ok: true });
  });

  it('counts concurrent wrong recovery phrases towards lockout', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const { phrase } = await t.ok('createRecoveryPhrase');
    await t.ok('signOut');
    const input = {
      username: 'owner',
      phrase: 'WRNG-WRNG-WRNG-WRNG-WRNG-WRNG',
      password: 'new-password',
      confirmPassword: 'new-password',
    };
    await Promise.all(Array.from({ length: 8 }, () => t.call('recoverWithPhrase', input)));
    expect(await t.call('recoverWithPhrase', { ...input, phrase })).toMatchObject({
      ok: false,
      error: { code: 'RATE_LIMITED' },
    });
  });

  it('protects the last administrator and refuses self-deactivation', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const me = (await t.ok('getAuthState')).session!;
    expect(await t.call('setUserActive', { userId: me.id, isActive: false })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION' },
    });
    const cashier = await t.ok('createUser', {
      username: 'cash1',
      displayName: 'C',
      role: 'cashier',
      password: 'cashier-pass',
      confirmPassword: 'cashier-pass',
    });
    expect(await t.ok('setUserActive', { userId: cashier.id, isActive: false })).toMatchObject({
      isActive: false,
    });
    await t.ok('signOut');
    expect((await t.call('signIn', { username: 'cash1', password: 'cashier-pass' })).ok).toBe(
      false,
    );
  });

  it('rejects duplicate usernames case-insensitively', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const r = await t.call('createUser', {
      username: 'OWNER',
      displayName: 'X',
      role: 'cashier',
      password: 'password1',
      confirmPassword: 'password1',
    });
    expect(r).toMatchObject({
      ok: false,
      error: { fieldErrors: { username: expect.stringMatching(/taken/) } },
    });
  });

  it('changes the own password only with the current password', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    expect(
      (
        await t.call('changeOwnPassword', {
          currentPassword: 'bad',
          newPassword: 'new-password',
          confirmPassword: 'new-password',
        })
      ).ok,
    ).toBe(false);
    await t.ok('changeOwnPassword', {
      currentPassword: 'correct horse',
      newPassword: 'new-password',
      confirmPassword: 'new-password',
    });
    await t.ok('signOut');
    expect((await t.call('signIn', { username: 'owner', password: 'new-password' })).ok).toBe(true);
  });

  it('rejects ambiguous recovery when multiple administrators exist', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const { phrase } = await t.ok('createRecoveryPhrase');
    await t.ok('createUser', {
      username: 'other',
      role: 'admin',
      displayName: 'Other administrator',
      password: 'other-test-pass',
      confirmPassword: 'other-test-pass',
    });
    await t.ok('signOut');
    const input = {
      username: '',
      newUsername: 'replacement',
      phrase,
      password: 'new-test-pass',
      confirmPassword: 'new-test-pass',
    };
    expect((await t.call('recoverWithPhrase', input)).ok).toBe(false);
    await t.ok('recoverWithPhrase', { ...input, username: 'owner' });
  });

  it('requires enrolled proof to rename an admin and keeps the same account ID', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const before = t.db.prepare("SELECT id FROM users WHERE username='owner'").get();
    await t.ok('createUser', {
      username: 'staff',
      role: 'cashier',
      displayName: 'Test staff',
      password: 'staff-test-pass',
      confirmPassword: 'staff-test-pass',
    });
    const { phrase } = await t.ok('createRecoveryPhrase');
    await t.ok('signOut');
    const input = {
      username: '',
      newUsername: 'new-owner',
      phrase,
      password: 'new-test-pass',
      confirmPassword: 'new-test-pass',
    };
    expect((await t.call('recoverWithPhrase', { ...input, phrase: 'invalid' })).ok).toBe(false);
    expect((await t.call('recoverWithPhrase', { ...input, newUsername: 'STAFF' })).ok).toBe(false);
    expect(t.db.prepare("SELECT id FROM users WHERE username='owner'").get()).toEqual(before);
    await t.ok('recoverWithPhrase', input);
    expect(t.db.prepare("SELECT id FROM users WHERE username='new-owner'").get()).toEqual(before);
    expect((await t.call('recoverWithPhrase', { ...input, username: 'new-owner' })).ok).toBe(false);
    await t.ok('signIn', { username: 'new-owner', password: input.password });
    expect((await t.ok('getRecoveryStatus')).hasPhrase).toBe(false);
  });

  it('lets an administrator reset a forgotten password with a one-time recovery phrase', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    expect((await t.ok('getRecoveryStatus')).hasPhrase).toBe(false);
    const { phrase } = await t.ok('createRecoveryPhrase');
    expect(phrase).toMatch(/^([2-9A-Z]{4}-){5}[2-9A-Z]{4}$/);
    expect((await t.ok('getRecoveryStatus')).hasPhrase).toBe(true);
    // Only a hash is stored.
    const stored = t.db.prepare('SELECT code_hash FROM admin_recovery_codes').get() as {
      code_hash: string;
    };
    expect(stored.code_hash).not.toContain(phrase.replace(/-/g, ''));
    await t.ok('signOut');
    const username = (
      t.db.prepare("SELECT username FROM users WHERE role = 'admin'").get() as {
        username: string;
      }
    ).username;
    const wrong = await t.call('recoverWithPhrase', {
      username,
      phrase: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA',
      password: 'recovered-pass',
      confirmPassword: 'recovered-pass',
    });
    expect(wrong.ok).toBe(false);
    // Lower case and spaces are accepted.
    await t.ok('recoverWithPhrase', {
      username,
      phrase: phrase.toLowerCase().replace(/-/g, ' '),
      password: 'recovered-pass',
      confirmPassword: 'recovered-pass',
    });
    expect((await t.call('signIn', { username, password: 'recovered-pass' })).ok).toBe(true);
    // Used up: the same phrase does not work twice.
    await t.ok('signOut');
    const again = await t.call('recoverWithPhrase', {
      username,
      phrase,
      password: 'another-pass-1',
      confirmPassword: 'another-pass-1',
    });
    expect(again.ok).toBe(false);
    const actions = (
      t.db
        .prepare("SELECT action FROM audit_log WHERE action LIKE 'auth.recovery%'")
        .all() as Array<{
        action: string;
      }>
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'auth.recovery_phrase_created',
        'auth.recovery_failed',
        'auth.recovery_used',
      ]),
    );
  });

  it('lets an administrator reset a forgotten password, audited', async () => {
    const t = makeBackend();
    await signInAdmin(t);
    const c = await t.ok('createUser', {
      username: 'cash1',
      displayName: 'C',
      role: 'cashier',
      password: 'cashier-pass',
      confirmPassword: 'cashier-pass',
    });
    await t.ok('resetUserPassword', {
      userId: c.id,
      password: 'brand-new-pass',
      confirmPassword: 'brand-new-pass',
    });
    await t.ok('signOut');
    expect((await t.call('signIn', { username: 'cash1', password: 'brand-new-pass' })).ok).toBe(
      true,
    );
    expect(
      t.db
        .prepare("SELECT count(*) AS n FROM audit_log WHERE action = 'user.password_reset'")
        .get(),
    ).toEqual({ n: 1 });
  });
});
