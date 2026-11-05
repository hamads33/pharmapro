import { z } from 'zod';
import type { Pool } from '../db/pool';
import { inTransaction } from '../db/tx';

export const CompanyInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    tagline: z.string().trim().max(140),
    supportEmail: z.union([z.literal(''), z.email().max(254)]),
    website: z.union([
      z.literal(''),
      z
        .url()
        .max(300)
        .refine((v) => v.startsWith('https://'), 'Use an https website'),
    ]),
    logo: z
      .string()
      .max(280_000)
      .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/)
      .nullable(),
  })
  .strict();
export const DEFAULT_COMPANY = {
  name: 'PharmaPro',
  tagline: 'Pharmacy software & licensing',
  supportEmail: '',
  website: '',
  logo: null as string | null,
};

export async function companyProfile(pool: Pool | null) {
  if (!pool) return DEFAULT_COMPANY;
  const { rows } = await pool.query(
    'SELECT name, tagline, support_email AS "supportEmail", website, logo FROM vendor_company WHERE singleton',
  );
  return rows[0] ?? DEFAULT_COMPANY;
}

export async function saveCompany(
  pool: Pool,
  adminId: string,
  input: z.infer<typeof CompanyInput>,
) {
  return inTransaction(pool, async (c) => {
    const before = (
      await c.query<{ logo: string | null }>(
        'SELECT logo FROM vendor_company WHERE singleton FOR UPDATE',
      )
    ).rows[0];
    await c.query(
      `UPDATE vendor_company SET name=$1, tagline=$2, support_email=$3, website=$4, logo=$5, updated_at=now() WHERE singleton`,
      [input.name, input.tagline, input.supportEmail, input.website, input.logo],
    );
    await c.query(
      `INSERT INTO license_audit(actor,admin_id,action,details) VALUES('vendor',$1,'company.updated',$2)`,
      [adminId, JSON.stringify({ name: input.name, logoChanged: before?.logo !== input.logo })],
    );
    return input;
  });
}

export async function platformOverview(pool: Pool) {
  const { rows } = await pool.query(`SELECT
    (SELECT count(*)::int FROM license_customers) AS customers,
    (SELECT count(*)::int FROM licenses WHERE status='active' AND (expires_at IS NULL OR expires_at>now())) AS "activeLicenses",
    (SELECT count(*)::int FROM installations WHERE status='active') AS "activeComputers",
    (SELECT count(*)::int FROM licenses WHERE status='active' AND expires_at BETWEEN now() AND now()+interval '30 days') AS "renewalsDue"`);
  const recent = await pool.query(
    `SELECT id, business_name AS "businessName", city, status, created_at AS "createdAt" FROM license_customers ORDER BY created_at DESC LIMIT 6`,
  );
  return { ...rows[0], recentCustomers: recent.rows };
}
