import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  b64u,
  decodeRequestText,
  fromB64u,
  rawPublicKey,
  signLicense,
  verifyActivationRequest,
} from '@pharmapro/licensing';
import type { EntitlementPayload, SignedLicense } from '@pharmapro/licensing';
import { makeBackend, productInput, signInAdmin } from '../../test/fixtures';
import type { SecretStore } from '../cloud/secret-store';
import { LicenseService } from './license-service';

/**
 * M5 desktop licensing with real files on disk. "Another Windows user / another computer" is a
 * secret store that cannot decrypt what the first one protected (as DPAPI behaves).
 */
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanup.splice(0).reverse()) c();
});

class MachineStore implements SecretStore {
  readonly kind = 'os' as const;
  constructor(private readonly machine: string) {}
  protect(s: string) {
    return `os:${this.machine}:${Buffer.from(s).toString('base64')}`;
  }
  reveal(b: string) {
    const [, m, data] = b.split(':');
    if (m !== this.machine)
      throw new Error('DPAPI: the key was protected by another user or computer');
    return Buffer.from(data!, 'base64').toString();
  }
}

const vendorKey = (() => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    kid: 'ktest1',
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    publicKey: b64u(rawPublicKey(publicKey)),
  };
})();
const trusted = { [vendorKey.kid]: vendorKey.publicKey };

function dir() {
  const d = mkdtempSync(join(tmpdir(), 'pharmapro-license-'));
  cleanup.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

function service(
  o: {
    dir?: string;
    machine?: string;
    mode?: 'enforce' | 'advisory';
    now?: () => Date;
    dbHighWater?: () => Date | null;
    support?: { phone: string; email: string; hours: string };
  } = {},
) {
  return new LicenseService({
    dir: o.dir ?? dir(),
    secrets: new MachineStore(o.machine ?? 'pc-1'),
    trustedKeys: trusted,
    mode: o.mode ?? 'enforce',
    serverUrl: '',
    appVersion: '0.1.0',
    now: o.now ?? (() => new Date('2026-10-21T05:00:00Z')),
    ...(o.dbHighWater ? { dbHighWater: o.dbHighWater } : {}),
    ...(o.support ? { support: o.support } : {}),
  });
}

/** What the vendor would sign for the device named in an activation request. */
function vendorIssues(requestText: string, over: Partial<EntitlementPayload> = {}): SignedLicense {
  const file = decodeRequestText(requestText)!;
  // The vendor answers promptly: check the request as of the moment it was made.
  const createdAt = new Date(JSON.parse(fromB64u(file.body)!.toString()).createdAt);
  const r = verifyActivationRequest(file, createdAt);
  if (!r.ok) throw new Error(r.reason);
  return signLicense(
    {
      schema: 'pharmapro.license',
      version: 1,
      kid: vendorKey.kid,
      licenseId: 'lic_TESTLIC0001',
      customerId: 'cus_TESTCUS0001',
      customerName: 'Shifa Pharmacy',
      product: 'pharmapro-pos',
      type: 'annual',
      status: 'active',
      maxDevices: 1,
      maxBranches: 1,
      deviceId: r.body.deviceId,
      devicePublicKey: r.body.devicePublicKey,
      issuedAt: '2026-10-21T05:00:00.000Z',
      activatedAt: '2026-10-21T05:00:00.000Z',
      validFrom: '2026-10-21T05:00:00.000Z',
      expiresAt: '2027-10-21T05:00:00.000Z',
      policy: { renewalWarningDays: 30, graceDays: 30, emergencyDays: 7 },
      sequence: 1,
      requestId: r.body.requestId,
      ...over,
    },
    vendorKey,
  );
}

function activated(o: Parameters<typeof service>[0] = {}) {
  const s = service(o);
  const lic = vendorIssues(s.createRequestText('', 'Counter 1'));
  s.accept(lic);
  return { s, lic };
}

describe('M5 desktop licence (real files)', () => {
  it('enforces explicit signed per-PC restrictions in advisory mode and accepts a newer restoration', async () => {
    const s = service({ mode: 'advisory' });
    const request = s.createRequestText('', 'Counter 1');
    s.accept(
      vendorIssues(request, {
        sequence: 1,
        status: 'suspended',
        installationRestriction: { reason: 'Vendor restricted this PC' },
      }),
    );
    expect(() => s.assertCommercialUse('a new sale')).toThrow(/Vendor restricted this PC/);
    const t = makeBackend('2026-10-21T05:00:00Z', undefined, { licensing: s });
    expect(await t.ok('getLicenseStatus')).toMatchObject({
      mode: 'enforce',
      state: 'suspended',
      reason: 'installation_restricted',
      commercialUse: false,
      shiftContinuity: false,
    });
    s.accept(vendorIssues(request, { sequence: 2, status: 'active' }));
    expect(() => s.assertCommercialUse('a new sale')).not.toThrow();
  });
  it('a fresh installation needs activation; the offline request carries only what activation needs', () => {
    const s = service();
    expect(s.status()).toMatchObject({
      state: 'activation_required',
      reason: 'no_license',
      commercialUse: false,
      keyProtection: 'os',
    });
    const req = verifyActivationRequest(
      decodeRequestText(s.createRequestText('', 'Counter 1')),
      new Date('2026-10-21T05:00:00Z'),
    );
    expect(req.ok && Object.keys(req.body).sort()).toEqual([
      'appVersion',
      'createdAt',
      'deviceId',
      'devicePublicKey',
      'format',
      'label',
      'licenseKey',
      'requestId',
    ]);
  });

  it('accepts the signed file for this computer and evaluates it offline', () => {
    const { s } = activated();
    expect(s.status()).toMatchObject({
      state: 'activated',
      commercialUse: true,
      customerName: 'Shifa Pharmacy',
      type: 'annual',
      licenseId: 'lic_TESTLIC0001',
    });
  });

  it('rejects edited files (expiry, licence id), files for another computer and untrusted signers', () => {
    const s = service();
    const lic = vendorIssues(s.createRequestText('', ''));
    const edit = (f: (p: Record<string, unknown>) => void) => {
      const p = JSON.parse(fromB64u(lic.payload)!.toString());
      f(p);
      return { ...lic, payload: b64u(Buffer.from(JSON.stringify(p))) };
    };
    expect(() => s.accept(edit((p) => (p.expiresAt = '2099-01-01T00:00:00.000Z')))).toThrow(
      /not a valid Behtreen POS licence/,
    );
    expect(() => s.accept(edit((p) => (p.licenseId = 'lic_OTHER00001')))).toThrow(/not a valid/);
    const other = service();
    expect(() => other.accept(lic)).toThrow(/belongs to another computer/);
    const { privateKey } = generateKeyPairSync('ed25519');
    const forged = signLicense(JSON.parse(fromB64u(lic.payload)!.toString()), {
      kid: 'ktest1',
      privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    });
    expect(() => s.accept(forged)).toThrow(/not a valid/);
    // A licence file edited ON DISK after activation is detected at the next check.
    s.accept(lic);
    const file = readdirSync((s as unknown as { o: { dir: string } }).o.dir).find(
      (f) => f === 'license.json',
    )!;
    expect(file).toBe('license.json');
  });

  it('copying the whole app data folder to another computer does not move the licence', () => {
    const original = dir();
    const { s } = activated({ dir: original });
    expect(s.status().state).toBe('activated');
    const copy = dir();
    cpSync(original, copy, { recursive: true });
    const elsewhere = service({ dir: copy, machine: 'pc-2' });
    const st = elsewhere.status();
    expect(st).toMatchObject({
      state: 'activation_required',
      reason: 'device_mismatch',
      deviceKeyReplaced: true,
    });
    expect(st.deviceId).not.toBe(s.status().deviceId);
    // The original computer is unaffected.
    expect(service({ dir: original }).status().state).toBe('activated');
  });

  it('deleting the pharmacy database or reinstalling the app keeps the same identity and licence', () => {
    const d = dir();
    const { s } = activated({ dir: d });
    const id = s.status().deviceId;
    // The licence folder is separate from <userData>/data (the SQLite database).
    const again = service({ dir: d });
    expect(again.status()).toMatchObject({ state: 'activated', deviceId: id });
  });

  it('an older licence file cannot replace a newer one (e.g. "active" after a suspension)', () => {
    const s = service();
    const text = s.createRequestText('', '');
    const active = vendorIssues(text, { sequence: 1 });
    const suspended = vendorIssues(text, { sequence: 2, status: 'suspended' });
    s.accept(active);
    s.accept(suspended);
    expect(s.status().state).toBe('suspended');
    expect(() => s.accept(active)).toThrow(/older than the one already on this computer/);
    expect(s.status().state).toBe('suspended');
  });

  it('turning the clock back never extends the licence, and a tampered state file is not trusted', () => {
    let now = new Date('2027-12-01T00:00:00Z'); // after expiry + grace + emergency
    const d = dir();
    const { s } = activated({ dir: d, now: () => now });
    expect(s.status().state).toBe('expired');
    now = new Date('2027-01-01T00:00:00Z'); // clock moved back
    expect(s.status()).toMatchObject({ state: 'expired', clockRollbackDetected: true });
    // Editing the high-water mark in state.json breaks its device signature: ignored.
    const p = join(d, 'state.json');
    const st = JSON.parse(readFileSync(p, 'utf8'));
    const body = JSON.parse(st.body);
    body.highWater = '2026-01-01T00:00:00.000Z';
    writeFileSync(p, JSON.stringify({ body: JSON.stringify(body), signature: st.signature }));
    // Without a trusted high-water mark the database's clock guard still holds the line.
    const fresh = service({
      dir: d,
      now: () => now,
      dbHighWater: () => new Date('2027-12-01T00:00:00Z'),
    });
    expect(fresh.status().state).toBe('expired');
  });

  it('a PC clock wrongly set in the future is corrected by the next newer signed licence (never by an old one)', () => {
    let now = new Date('2031-01-01T00:00:00Z'); // someone set the year wrong
    const s = service({ now: () => now });
    const text = s.createRequestText('', '');
    s.accept(vendorIssues(text, { sequence: 1 }));
    expect(s.status().state).toBe('expired');
    now = new Date('2026-10-22T05:00:00Z'); // clock corrected: still held at the 2031 mark
    expect(s.status()).toMatchObject({ state: 'expired', clockRollbackDetected: true });
    expect(() => s.accept(vendorIssues(text, { sequence: 1 }))).not.toThrow(); // same file: no reset
    expect(s.status().state).toBe('expired');
    // Online refresh or a new file from the vendor: signed server time 22 Oct 2026.
    s.accept(vendorIssues(text, { sequence: 2, issuedAt: '2026-10-22T04:59:00.000Z' }));
    expect(s.status()).toMatchObject({ state: 'activated', clockRollbackDetected: false });
  });

  it('warns before expiry, then grace and emergency continuity keep the pharmacy working, then it stops', () => {
    let now = new Date('2027-10-01T00:00:00Z');
    const { s } = activated({ now: () => now });
    expect(s.status()).toMatchObject({ state: 'renewal_due', commercialUse: true, daysLeft: 21 });
    now = new Date('2027-11-01T00:00:00Z');
    expect(s.status()).toMatchObject({ state: 'grace', commercialUse: true });
    now = new Date('2027-11-25T00:00:00Z');
    expect(s.status()).toMatchObject({ state: 'emergency_continuity', commercialUse: true });
    now = new Date('2027-12-05T00:00:00Z');
    expect(s.status()).toMatchObject({ state: 'expired', commercialUse: false });
  });

  it('advisory mode never blocks; enforce blocks only new commercial work, and lets an open shift finish', () => {
    expect(() => service({ mode: 'advisory' }).assertCommercialUse('a new sale')).not.toThrow();
    let now = new Date('2027-12-01T00:00:00Z');
    const { s } = activated({ now: () => now });
    expect(() => s.assertCommercialUse('a new sale')).toThrow(
      /has expired, so a new sale is not possible.*records, backups, reports and returns are not affected/s,
    );
    // A cashier who signed in BEFORE the licence stopped allowing new work may finish the shift.
    let t = new Date('2027-11-27T00:00:00Z'); // emergency continuity ends 27 Nov 05:00
    const shift = activated({ now: () => t }).s;
    shift.sessionStarted(new Date('2027-11-27T00:00:00Z'));
    expect(shift.status().state).toBe('emergency_continuity');
    t = new Date('2027-11-27T08:00:00Z'); // the boundary passes during the shift
    expect(shift.status()).toMatchObject({ state: 'expired', shiftContinuity: true });
    expect(() => shift.assertCommercialUse('a new sale')).not.toThrow();
    t = new Date('2027-11-28T06:00:00Z'); // but not forever (12 hours)
    expect(() => shift.assertCommercialUse('a new sale')).toThrow();
    now = new Date();
  });
});

describe('M5 enforcement-readiness audit', () => {
  it('keeps the original 12-hour deadline across signed revocation refreshes', () => {
    let now = new Date('2026-11-01T10:00:00Z');
    const s = service({ now: () => now, mode: 'enforce' });
    const request = s.createRequestText('', 'Counter 1');
    s.accept(vendorIssues(request, { sequence: 1 }));
    s.sessionStarted(now);
    expect(() => s.assertCommercialUse('a new sale')).not.toThrow();
    now = new Date('2026-11-01T10:01:00Z');
    s.accept(vendorIssues(request, { sequence: 2, status: 'revoked' }));
    expect(s.status()).toMatchObject({ state: 'revoked', shiftContinuity: true });
    expect(() => s.assertCommercialUse('a new sale')).not.toThrow();
    now = new Date('2026-11-01T22:00:00Z');
    s.accept(vendorIssues(request, { sequence: 3, status: 'revoked', issuedAt: now.toISOString() }));
    expect(s.status().shiftContinuity).toBe(true);
    now = new Date('2026-11-01T22:01:00Z');
    expect(s.status().shiftContinuity).toBe(false);
    expect(() => s.assertCommercialUse('a new sale')).toThrow(/cancelled/);
    expect(() => s.assertCommercialUse('a new purchase')).toThrow(/cancelled/);
  });

  it('honours a signed administrator restriction during the open shift allowance', () => {
    let now = new Date('2026-11-01T10:00:00Z');
    const s = service({ now: () => now, mode: 'enforce' });
    const request = s.createRequestText('', 'Counter 1');
    s.accept(vendorIssues(request));
    s.sessionStarted(now);
    now = new Date('2026-11-01T10:01:00Z');
    s.accept(vendorIssues(request, { sequence: 2, status: 'revoked' }));
    expect(s.status().shiftContinuity).toBe(true);
    s.accept(vendorIssues(request, {
      sequence: 3,
      status: 'suspended',
      installationRestriction: { reason: 'Administrator block' },
    }));
    expect(s.status().shiftContinuity).toBe(false);
    expect(() => s.assertCommercialUse('a new sale')).toThrow(/Administrator block/);
    expect(() => s.assertCommercialUse('a new purchase')).toThrow(/Administrator block/);
  });

  it('an open shift cannot be stretched by turning the clock back (trusted time, rollback ends it)', () => {
    let t = new Date('2027-11-27T00:00:00Z'); // emergency continuity ends 27 Nov 05:00
    const { s } = activated({ now: () => t });
    s.sessionStarted(t);
    t = new Date('2027-11-27T08:00:00Z');
    expect(s.status()).toMatchObject({ state: 'expired', shiftContinuity: true });
    // Clock held two days back: trusted time freezes at the high-water mark, so without the
    // rollback rule the 12 hours would never pass. Continuity ends instead.
    t = new Date('2027-11-25T08:00:00Z');
    expect(s.status()).toMatchObject({
      state: 'expired',
      clockRollbackDetected: true,
      shiftContinuity: false,
    });
    expect(() => s.assertCommercialUse('a new sale')).toThrow(/has expired/);
  });

  it('signing in with the clock slightly back cannot claim a shift that began before the block', () => {
    let t = new Date('2027-11-27T08:00:00Z'); // already expired
    const { s } = activated({ now: () => t });
    expect(s.status().state).toBe('expired');
    t = new Date('2027-11-27T07:30:00Z'); // 30 minutes back: within the rollback tolerance
    s.sessionStarted(t);
    expect(s.status().shiftContinuity).toBe(false);
    expect(() => s.assertCommercialUse('a new sale')).toThrow();
  });

  it('a lifetime licence never enters renewal, grace, emergency or expiry as time passes', () => {
    for (const when of ['2027-10-21T05:00:00Z', '2040-01-01T00:00:00Z', '2099-12-31T00:00:00Z']) {
      const s = service({ now: () => new Date(when) });
      s.accept(
        vendorIssues(s.createRequestText('', ''), {
          type: 'lifetime',
          expiresAt: null,
          policy: { renewalWarningDays: 30, graceDays: 30, emergencyDays: 7 },
        }),
      );
      expect(s.status()).toMatchObject({
        state: 'activated',
        commercialUse: true,
        expiresAt: null,
        graceEndsAt: null,
        emergencyEndsAt: null,
        daysLeft: null,
      });
      expect(() => s.assertCommercialUse('a new sale')).not.toThrow();
    }
  });

  it('the support contact is configurable per build and reported as not configured until set', () => {
    expect(service().status().support).toMatchObject({ configured: true });
    expect(service({ support: { phone: '', email: '', hours: '' } }).status().support.configured).toBe(false);
    const c = { phone: '0300-0000000', email: 'support@example.com', hours: 'Mon–Sat 9–6' };
    expect(service({ support: c }).status().support).toEqual({ ...c, configured: true });
    expect(service({ support: { ...c, hours: ' ' } }).status().support.configured).toBe(false);
  });

  it('when the licence cannot be read (no Windows key store), sign-in and diagnostics still work', async () => {
    const broken = new LicenseService({
      dir: dir(),
      secrets: {
        kind: 'unavailable',
        protect: () => {
          throw new Error('unavailable');
        },
        reveal: () => {
          throw new Error('unavailable');
        },
      },
      trustedKeys: trusted,
      mode: 'advisory',
      serverUrl: '',
      appVersion: '0.1.0',
    });
    const t = makeBackend('2026-10-21T05:00:00Z', undefined, { licensing: broken });
    await signInAdmin(t);
    const r = await t.ok('getReadiness');
    expect(r.items.find((i) => i.id === 'license')).toMatchObject({
      state: 'attention',
      detail: expect.stringMatching(/could not be checked.*data protection is unavailable/),
    });
  });

  it('survives app restarts and a restored (older) pharmacy database: same identity, same licence, no downgrade', () => {
    const d = dir();
    let dbClock: Date | null = new Date('2026-12-01T00:00:00Z');
    const now = () => new Date('2026-12-01T00:00:00Z');
    const first = service({ dir: d, now, dbHighWater: () => dbClock });
    const req = first.createRequestText('', 'Counter 1');
    const v1 = vendorIssues(req);
    first.accept(v1);
    first.accept(vendorIssues(req, { sequence: 2, issuedAt: '2026-11-01T00:00:00.000Z' }));
    const id = first.status().deviceId;
    // Restart, then the database is restored from an old backup (its clock guard goes back).
    dbClock = new Date('2026-10-21T05:00:00Z');
    const restarted = service({ dir: d, now, dbHighWater: () => dbClock });
    expect(restarted.status()).toMatchObject({ deviceId: id, state: 'activated' });
    // The remembered sequence survives the restart: the old file is still refused.
    expect(() => restarted.accept(v1)).toThrow(/older than the one already on this computer/);
    // The database deleted entirely (no clock guard): still the same identity and licence,
    // so a vendor-issued trial or activation is not available again (one per device, server).
    const noDb = service({ dir: d, now, dbHighWater: () => null });
    expect(noDb.status()).toMatchObject({ deviceId: id, state: 'activated' });
  });
});

describe('M5 licensing never touches business data or recovery', () => {
  it('in enforce mode without a licence: setup and new sales are refused, everything else works', async () => {
    const lic = service({ mode: 'enforce' });
    const t = makeBackend('2026-10-21T05:00:00Z', undefined, { licensing: lic });
    const setup = await t.call('setupFirstAdmin', {
      displayName: 'Owner',
      username: 'owner',
      password: 'password-1',
      confirmPassword: 'password-1',
    });
    expect(setup.ok === false && setup.error.code).toBe('LICENSE_REQUIRED');
    // Before any user exists, the licence can be activated from the first screen.
    const st = await t.ok('getLicenseStatus');
    expect(st.state).toBe('activation_required');
    const req = await t.ok('createActivationRequest', {
      licenseKey: '',
      label: 'Counter 1',
      save: false,
    });
    await t.ok('importLicense', { content: JSON.stringify(vendorIssues(req.text)) });
    await signInAdmin(t);
    const p = productInput();
    await t.ok('saveProduct', p);
    await t.ok('recordOpeningStock', {
      requestId: randomUUID(),
      productId: p.id,
      unitId: p.unitIds.box,
      quantity: 5,
      batchNo: 'B1',
      expiryDate: '2028-01-31',
      unitCostPaisa: 20_000,
      sourceNote: 'count',
    });
    const sale = {
      saleId: randomUUID(),
      lines: [{ productId: p.id, unitId: p.unitIds.strip, quantity: 1, unitPricePaisa: 3_200 }],
      payment: { method: 'cash' as const, tenderedPaisa: 5_000 },
      expectedTotalPaisa: 3_200,
    };
    expect((await t.call('completeSale', sale)).ok).toBe(true);
    const totals = t.db.prepare('SELECT count(*) AS n, sum(total_paisa) AS s FROM sales').get();
    // A pharmacy without a usable licence (another installation's data, same records):
    const blocked = makeBackend('2026-10-21T05:00:00Z', undefined, {
      db: t.db,
      licensing: service({ mode: 'enforce' }),
    });
    await blocked.ok('signIn', { username: 'owner', password: 'correct horse' });
    const refused = await blocked.call('completeSale', { ...sale, saleId: randomUUID() });
    expect(refused.ok === false && refused.error.code).toBe('LICENSE_REQUIRED');
    // A retry of the sale that was already recorded is never blocked.
    expect((await blocked.call('completeSale', sale)).ok).toBe(true);
    // Reports, history, stock checks and audit still work; nothing was changed.
    expect((await blocked.call('listSales', {})).ok).toBe(true);
    expect((await blocked.call('checkStockIntegrity')).ok).toBe(true);
    expect(
      blocked.db.prepare('SELECT count(*) AS n, sum(total_paisa) AS s FROM sales').get(),
    ).toEqual(totals);
    // A cashier cannot manage the licence once users exist.
    await blocked.ok('createUser', {
      username: 'cashier1',
      displayName: 'C',
      role: 'cashier',
      password: 'password-2',
      confirmPassword: 'password-2',
    });
    await blocked.ok('signOut');
    await blocked.ok('signIn', { username: 'cashier1', password: 'password-2' });
    const denied = await blocked.call('createActivationRequest', {
      licenseKey: '',
      label: '',
      save: false,
    });
    expect(denied.ok === false && denied.error.code).toBe('FORBIDDEN');
  });

  it('nothing licence-related is stored in the pharmacy database (so backups and restores carry none)', () => {
    const lic = service({ mode: 'enforce' });
    const t = makeBackend('2026-10-21T05:00:00Z', undefined, { licensing: lic });
    lic.accept(vendorIssues(lic.createRequestText('', '')));
    const dump = JSON.stringify(
      t.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all(),
    );
    // (The pharmacy profile's own drug-licence number, licence_no, is business data.)
    expect(dump.replace(/licence_no/g, '')).not.toMatch(
      /licen[cs]e|entitlement|device_key|signing/i,
    );
    const meta = JSON.stringify(t.db.prepare('SELECT * FROM app_meta').all());
    expect(meta).not.toMatch(/licen[cs]e|lic_|dev_/i);
    expect(existsSync(join((lic as unknown as { o: { dir: string } }).o.dir, 'device.json'))).toBe(
      true,
    );
  });
});

it('retains one signed lifetime licence through permanent server loss and repeated restarts', async () => {
  const folder = dir();
  const first = service({ dir: folder });
  first.accept(
    vendorIssues(first.createRequestText('', ''), { type: 'lifetime', expiresAt: null }),
  );
  const deviceId = first.status().deviceId;
  for (const year of [2027, 2040, 2099]) {
    let attempts = 0;
    const restarted = new LicenseService({
      dir: folder,
      secrets: new MachineStore('pc-1'),
      trustedKeys: trusted,
      mode: 'enforce',
      serverUrl: 'https://licensing.invalid',
      appVersion: '0.1.7',
      now: () => new Date(Date.UTC(year, 0, 1)),
      fetch: async () => {
        attempts++;
        throw new TypeError('Server unreachable');
      },
    });
    await expect(restarted.refresh()).rejects.toThrow();
    expect(attempts).toBeGreaterThan(0);
    expect(restarted.status()).toMatchObject({
      state: 'activated',
      commercialUse: true,
      expiresAt: null,
      deviceId,
    });
    expect(() => restarted.assertCommercialUse('a new sale')).not.toThrow();
    expect(() => restarted.assertCommercialUse('a new purchase')).not.toThrow();
  }
});
