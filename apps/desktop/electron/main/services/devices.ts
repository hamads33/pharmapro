import type { DeviceStatus } from '@pharmapro/contracts';

/**
 * Hardware boundaries (PRD §3.5, §3.6). Interfaces only (M0–M2A): no adapter is implemented, so
 * no status here may claim a device is working. Real adapters arrive in M2B and must be proven
 * with the purchased scanner/printer before any state becomes `ready`.
 */

export interface ReceiptLine {
  description: string;
  unitLabel: string;
  quantity: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

/** Frozen into print_jobs.payload when the sale commits; a printer adapter renders it later. */
export interface ReceiptDocument {
  receiptNumber: string;
  issuedAtUtc: string;
  businessDate: string;
  cashierName: string;
  lines: ReceiptLine[];
  subtotalPaisa: number;
  totalPaisa: number;
  paymentMethod: 'cash';
  tenderedPaisa: number;
  changePaisa: number;
}

export type PrintOutcome =
  | { status: 'printed' }
  | {
      status: 'failed';
      reason: 'not_configured' | 'offline' | 'out_of_paper' | 'driver_error';
      message: string;
    };

/** Printing happens only AFTER a sale is committed; failure never invalidates a sale (PRT-03/04). */
export interface ReceiptPrinter {
  print(receipt: ReceiptDocument): Promise<PrintOutcome>;
}

/**
 * Print queue over the print_jobs table (M2B). Contract only — no implementation exists, so every
 * job stays `pending` and the UI says the receipt was not printed:
 *  - claim the oldest `pending`/`failed` job (status → printing, attempts + 1) in a transaction;
 *  - call ReceiptPrinter.print OUTSIDE any transaction;
 *  - record `printed` (printed_at) or `failed` (last_error); the sale itself is never touched;
 *  - on startup, a job left in `printing` is moved back to `failed` ("unknown — check the paper")
 *    so a crash mid-print can never print twice without a cashier choosing to reprint.
 */
export interface PrintQueue {
  pendingCount(): number;
  runOnce(printer: ReceiptPrinter): Promise<{ jobId: string; outcome: PrintOutcome } | null>;
  recoverInterrupted(): number;
}

/**
 * Keyboard-wedge scanners type into the focused field; recognition happens in the renderer's
 * search input. A future serial/HID-POS adapter would implement this instead.
 */
export interface BarcodeScanSource {
  onScan(listener: (raw: string) => void): () => void;
}

export function getDeviceStatus(): DeviceStatus {
  return {
    printer: {
      state: 'not_configured',
      label: 'Printer not configured',
      detail:
        'No printer is set up. Each sale saves a receipt print job as pending; physical printing arrives with M2B once the printer model, paper width (80 mm recommended) and driver mode are decided (D-05).',
    },
    scanner: {
      state: 'unverified',
      label: 'Scanner not verified',
      detail:
        'USB keyboard-mode scanners type into the search field. No scanner has been tested with this app yet (decision D-04).',
    },
  };
}
