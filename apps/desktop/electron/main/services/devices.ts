import type { DeviceStatus } from '@pharmapro/contracts';
import type { ReceiptPharmacy } from '@pharmapro/domain';

/**
 * Hardware boundaries (PRD §3.5, §3.6).
 *  - Printer (M2B-1): driver abstraction and queue in `services/printing/`. Its health is computed
 *    by `PrintService.health()` and never claims a device is connected just because it is saved.
 *  - Scanner: keyboard-wedge input (iTech IT-5 VF-USB identified; not yet verified with this app).
 */

export interface ReceiptLine {
  description: string;
  unitLabel: string;
  quantity: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

/**
 * Frozen into print_jobs.payload when the sale commits. The print queue
 * (`services/printing/print-service.ts`) renders it with `receiptHtml()`; reprints reuse it as is.
 */
export interface ReceiptDocument {
  receiptNumber: string;
  issuedAtUtc: string;
  businessDate: string;
  cashierName: string;
  lines: ReceiptLine[];
  subtotalPaisa: number;
  discountPaisa: number;
  taxPaisa: number;
  totalPaisa: number;
  paymentMethod: 'cash';
  tenderedPaisa: number;
  changePaisa: number;
  /** Customer the bill was for, if any (frozen at sale time). */
  customerName?: string;
  /** Part of the total put on the customer's account (khata). */
  onAccountPaisa?: number;
  /** Pharmacy identity at the moment of sale (null when no profile was set up). */
  pharmacy: ReceiptPharmacy | null;
}

/**
 * Keyboard-wedge scanners type into the focused field; recognition happens in the renderer's
 * search input. A future serial/HID-POS adapter would implement this instead.
 */
export interface BarcodeScanSource {
  onScan(listener: (raw: string) => void): () => void;
}

const NO_PRINT_SERVICE: DeviceStatus['printer'] = {
  state: 'not_configured',
  label: 'Printer not set up',
  detail: 'The local database is not available, so printer settings cannot be read.',
};

export function getDeviceStatus(printer: DeviceStatus['printer'] = NO_PRINT_SERVICE): DeviceStatus {
  return {
    printer,
    scanner: {
      state: 'unverified',
      label: 'Scanner not verified',
      detail:
        'iTech IT-5 VF-USB (keyboard mode) types into the search field. Not yet verified with this app on the checkout PC (W-15…W-20, W-35).',
    },
  };
}
