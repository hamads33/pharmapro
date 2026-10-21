import type { InstalledPrinter } from '@pharmapro/contracts';
import type { DriverResult, PrinterDriver, PrintRequest } from './driver';

export type SimulatedBehaviour =
  | { kind: 'succeed' }
  | { kind: 'fail'; code: 'driver_error' | 'cancelled' | 'invalid_settings' }
  /** Never answers (a hung spooler). */
  | { kind: 'hang' }
  /** Answers after a delay. */
  | { kind: 'delay'; ms: number };

export const SIMULATED_PRINTER_NAME = 'PharmaPro Simulated Receipt Printer';

/**
 * Test double for automated tests and development (`PHARMAPRO_SIMULATED_PRINTER=1`, never in a
 * packaged build). Records every request so tests can inspect exactly what would be printed.
 * Its success means "the queue behaved correctly", NOT "a receipt was physically printed".
 */
export class SimulatedPrinterDriver implements PrinterDriver {
  readonly mode = 'simulated' as const;
  readonly printed: PrintRequest[] = [];
  behaviour: SimulatedBehaviour = { kind: 'succeed' };
  installed: string[] = [SIMULATED_PRINTER_NAME];
  listError: Error | null = null;

  async listPrinters(): Promise<InstalledPrinter[]> {
    if (this.listError) throw this.listError;
    return this.installed.map((name, i) => ({
      name,
      displayName: name,
      isDefault: i === 0,
      reportedStatus: 'Simulated — not a real device',
      simulated: true,
    }));
  }

  async print(request: PrintRequest): Promise<DriverResult> {
    if (!this.installed.includes(request.printerName))
      return { ok: false, code: 'printer_not_found', message: 'not installed' };
    const b = this.behaviour;
    if (b.kind === 'hang') return new Promise<DriverResult>(() => undefined);
    if (b.kind === 'delay') await new Promise((r) => setTimeout(r, b.ms));
    if (b.kind === 'fail') return { ok: false, code: b.code, message: `simulated ${b.code}` };
    this.printed.push(request);
    return { ok: true };
  }
}
