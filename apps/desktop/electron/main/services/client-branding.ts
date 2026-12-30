import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../db/query';
import type { LocalDatabase } from '../db/sqlite';

export interface ClientBranding {
  name: string;
  reportLogo: string;
  receiptLogo: string;
}

export function readClientBranding(resources: string): ClientBranding | undefined {
  let contents: string;
  try {
    contents = readFileSync(join(resources, 'client-branding.json'), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const { name, reportLogo, receiptLogo } = JSON.parse(contents) as ClientBranding;
  const validLogo = (logo: unknown) =>
    typeof logo === 'string' &&
    logo.length <= 250000 &&
    /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(logo);
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 40 ||
    !validLogo(reportLogo) ||
    !validLogo(receiptLogo)
  ) {
    throw new Error('Invalid packaged client branding');
  }
  return { name: name.trim(), reportLogo, receiptLogo };
}

/** Called inside first-admin setup so branding and account creation commit together. */
export function applyClientBranding(
  db: LocalDatabase,
  branding: ClientBranding,
  adminId: string,
  now: string,
) {
  run(
    db,
    `INSERT INTO pharmacy_profile
    (id, name, address1, address2, phone, licence_no, footer, updated_at, updated_by)
    VALUES (1, ?, '', '', '', '', '', ?, ?) ON CONFLICT(id) DO NOTHING`,
    branding.name,
    now,
    adminId,
  );
  run(
    db,
    `INSERT INTO branding (id, app_name, logo, updated_at, updated_by)
    VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    branding.name,
    branding.reportLogo,
    now,
    adminId,
  );
  run(
    db,
    `UPDATE printer_settings SET receipt_design = ?, updated_at = ?, updated_by = ?
    WHERE id = 1 AND receipt_design IS NULL`,
    JSON.stringify({ showLogo: true, receiptLogo: branding.receiptLogo }),
    now,
    adminId,
  );
}
