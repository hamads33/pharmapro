import type { DeviceStatus } from '@pharmapro/contracts';

/**
 * Hardware boundaries (PRD §3.5, §3.6). Interfaces only in M0: no adapter is implemented, so
 * no status here may claim a device is working. Real adapters arrive in M2 and must be proven
 * with the purchased scanner/printer before any state becomes `ready`.
 */

export interface ReceiptLine {
  description: string;
  unitLabel: string;
  quantity: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

export interface ReceiptDocument {
  receiptNumber: string;
  issuedAtUtc: string;
  lines: ReceiptLine[];
  totalPaisa: number;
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
        'Receipt printing is planned for M2. Printer model, paper width (80 mm recommended) and driver mode are pending decision D-05.',
    },
    scanner: {
      state: 'unverified',
      label: 'Scanner not verified',
      detail:
        'USB keyboard-mode scanners type into the search field. No scanner has been tested with this app yet (decision D-04).',
    },
  };
}
