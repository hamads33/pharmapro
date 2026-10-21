import type { PharmacyProfile, PharmacyProfileInput } from '@pharmapro/contracts';
import type { ReceiptPharmacy } from '@pharmapro/domain';
import { one, run, transaction } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';
import { writeAudit } from './audit';
import type { ActionContext } from './context';

interface ProfileRow {
  name: string;
  address1: string;
  address2: string;
  phone: string;
  licence_no: string;
  footer: string;
  updated_at: string;
}

/** Pharmacy identity printed on receipts (Settings › Pharmacy profile, admin only). */
export function readProfile(db: LocalDatabase): PharmacyProfile {
  const r = one<ProfileRow>(db, 'SELECT * FROM pharmacy_profile WHERE id = 1');
  return r
    ? {
        configured: true,
        name: r.name,
        address1: r.address1,
        address2: r.address2,
        phone: r.phone,
        licenceNo: r.licence_no,
        footer: r.footer,
        updatedAt: r.updated_at,
      }
    : {
        configured: false,
        name: '',
        address1: '',
        address2: '',
        phone: '',
        licenceNo: '',
        footer: '',
        updatedAt: null,
      };
}

export function toReceiptPharmacy(
  p: PharmacyProfileInput | PharmacyProfile,
): ReceiptPharmacy | null {
  if (!p.name.trim()) return null;
  return {
    name: p.name,
    addressLines: [p.address1, p.address2].filter((l) => l.trim()),
    phone: p.phone.trim() || null,
    licenceNo: p.licenceNo.trim() || null,
    footer: p.footer.trim() || null,
  };
}

/** The identity to freeze into a sale's receipt at the moment of sale. */
export function receiptPharmacySnapshot(db: LocalDatabase): ReceiptPharmacy | null {
  return toReceiptPharmacy(readProfile(db));
}

export function saveProfile(
  db: LocalDatabase,
  ctx: ActionContext,
  input: PharmacyProfileInput,
): PharmacyProfile {
  transaction(db, () => {
    const before = readProfile(db);
    run(
      db,
      `INSERT INTO pharmacy_profile (id, name, address1, address2, phone, licence_no, footer, updated_at, updated_by)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, address1 = excluded.address1, address2 = excluded.address2,
         phone = excluded.phone, licence_no = excluded.licence_no, footer = excluded.footer,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      input.name,
      input.address1,
      input.address2,
      input.phone,
      input.licenceNo,
      input.footer,
      ctx.now.toISOString(),
      ctx.actor.id,
    );
    writeAudit(db, {
      userId: ctx.actor.id,
      action: 'profile.save',
      entityType: 'pharmacy_profile',
      summary: `Updated the pharmacy profile printed on receipts (${input.name})`,
      details: { before: before.configured ? before : null, after: input },
      at: ctx.now,
    });
  });
  return readProfile(db);
}
