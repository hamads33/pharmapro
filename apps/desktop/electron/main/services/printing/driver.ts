import type { InstalledPrinter } from '@pharmapro/contracts';
import type { ReceiptFormat } from '@pharmapro/domain';

/**
 * Printer boundary (PRD §3.6). The print queue only talks to this interface:
 *  - `ElectronPrinterDriver` prints through the installed Windows printer driver (real use);
 *  - `SimulatedPrinterDriver` is for automated tests and development only. A simulated success
 *    proves the queue logic, never that paper came out of a real printer.
 */
export interface PrintRequest {
  /** Self-contained receipt HTML from `receiptHtml()` (escaped, no scripts). */
  html: string;
  /** Windows printer queue name. Never empty: an empty name would silently use the default. */
  printerName: string;
  format: ReceiptFormat;
  /** Shown in the Windows print queue, e.g. "Receipt 7C54-000123". */
  documentName: string;
}

export type DriverErrorCode =
  'printer_not_found' | 'driver_error' | 'cancelled' | 'invalid_settings' | 'render_error';

export type DriverResult = { ok: true } | { ok: false; code: DriverErrorCode; message: string };

export interface PrinterDriver {
  readonly mode: 'windows_driver' | 'simulated';
  listPrinters(): Promise<InstalledPrinter[]>;
  /** Resolves when the driver/spooler accepted or refused the job. May hang (the caller times out). */
  print(request: PrintRequest): Promise<DriverResult>;
}

/** Plain-language text for each driver failure (UX-11). */
export const DRIVER_MESSAGES: Record<DriverErrorCode | 'timeout' | 'not_configured', string> = {
  printer_not_found:
    'The selected receipt printer is not installed in Windows (or was renamed). Check the USB cable and the driver, then choose the printer again in Settings › Receipt printer.',
  driver_error:
    'Windows could not print the receipt. Check that the printer is switched on, has paper, the cover is closed and the USB cable is connected, then try again.',
  cancelled:
    'The print job was cancelled in Windows. Nothing is assumed printed; you can try again.',
  invalid_settings:
    'The printer driver rejected the paper settings. Check paper width and margins in Settings › Receipt printer.',
  render_error:
    'The receipt could not be prepared for printing. Try again; if it repeats, restart the app.',
  timeout:
    'The printer did not answer in time. The receipt may or may not have printed — check the paper before printing again.',
  not_configured:
    'No receipt printer is selected. An administrator can choose one in Settings › Receipt printer.',
};
