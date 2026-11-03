import { z } from 'zod';
import { Id } from './common';

/** Built-in Pakistan medicine reference catalogue (read-only; separate from pharmacy data). */
export const ReferenceStatus = z.object({
  state: z.enum(['ready', 'preparing', 'unavailable']),
  datasetVersion: z.string().nullable(),
  counts: z.record(z.string(), z.number()).nullable(),
  message: z.string().nullable(),
});
export type ReferenceStatus = z.infer<typeof ReferenceStatus>;

export const ReferenceSearchInput = z
  .object({
    query: z.string().trim().max(100),
    form: z.string().trim().max(40).nullable().default(null),
    offset: z.number().int().min(0).max(100_000).default(0),
  })
  .strict();
export type ReferenceSearchInput = z.infer<typeof ReferenceSearchInput>;

export const ReferenceSearchRow = z.object({
  medicineId: z.string(),
  productName: z.string().nullable(),
  strength: z.string().nullable(),
  dosageForm: z.string().nullable(),
  genericName: z.string().nullable(),
  registrationNumber: z.string().nullable(),
  manufacturer: z.string().nullable(),
  packCount: z.number().int(),
  latestRetailPaisa: z.number().int().nullable(),
  linked: z.boolean(),
});
export const ReferenceSearchResult = z.object({
  status: ReferenceStatus,
  total: z.number().int(),
  items: z.array(ReferenceSearchRow),
  forms: z.array(z.string()),
});
export type ReferenceSearchResult = z.infer<typeof ReferenceSearchResult>;

const Loose = z.record(z.string(), z.unknown());
export const ReferenceMedicine = z.object({
  datasetVersion: z.string(),
  medicine: Loose,
  packs: z.array(Loose),
  prices: z.array(Loose),
  sources: z.array(Loose),
  reviewIssues: z.array(Loose),
  suppliers: z.array(Loose),
  /** Pharmacy products already linked to this medicine's packs. */
  links: z.array(z.object({ packId: z.string(), productId: Id, productName: z.string() })),
});
export type ReferenceMedicine = z.infer<typeof ReferenceMedicine>;

export const ReferenceMedicineInput = z.object({ medicineId: z.string().min(1).max(80) }).strict();
export const LinkReferencePackInput = z
  .object({
    productId: Id,
    medicineId: z.string().min(1).max(80),
    packId: z.string().min(1).max(80),
  })
  .strict();
export type LinkReferencePackInput = z.infer<typeof LinkReferencePackInput>;
