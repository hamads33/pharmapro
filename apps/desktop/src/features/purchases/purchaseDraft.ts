import type { ProductDetail } from '@pharmapro/contracts';
import { karachiToday } from '@pharmapro/domain';
import { newId } from '../../lib/ids';

export interface DraftLine {
  key: string;
  product: ProductDetail;
  unitId: string;
  quantity: string;
  batchNo: string;
  expiry: string;
  unitCost: string;
}

export interface PurchaseDraft {
  /** Idempotency key: stays the same across retries, renewed only after a successful post. */
  requestId: string;
  supplierId: string;
  invoiceNo: string;
  invoiceDate: string;
  notes: string;
  lines: DraftLine[];
}

export const newDraft = (): PurchaseDraft => ({
  requestId: newId(),
  supplierId: '',
  invoiceNo: '',
  invoiceDate: karachiToday(),
  notes: '',
  lines: [],
});

/**
 * Unposted draft kept in memory while the app runs, so switching to another screen mid-entry
 * does not lose work. Not saved to disk (drafts are not business records).
 */
let saved: PurchaseDraft | null = null;
export const draftStore = {
  load: (): PurchaseDraft => saved ?? newDraft(),
  save: (d: PurchaseDraft | null) => {
    saved = d;
  },
};
