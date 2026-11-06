import { randomUUID } from 'node:crypto';
import { IPC_METHODS } from '@pharmapro/contracts';
import type { IpcMethod, PrintJobView, ReturnDetail, SaleDetail } from '@pharmapro/contracts';
import { AppError } from '../errors';
import type { IpcHandlers } from '../ipc';
import type { DriverResult, PrintRequest, PrinterDriver } from '../services/printing/driver';
import type { ClientConfig } from './client';
import type { CounterSession } from './counter-session';

/**
 * IPC on a LAN counter (M6B). The renderer is the same as on the main counter; here the checkout,
 * shift and receipt calls go to the branch engine over the pinned TLS link, a few things stay on
 * this PC (app info, its own licence and devices, its receipt printer), and everything that changes
 * branch records outside checkout is refused with a plain explanation. Nothing is ever written to a
 * local ledger on this PC.
 */
const REMOTE: IpcMethod[] = [
  'checkoutLookup',
  'getSaleForReturn',
  'listReturns',
  'getReturn',
  'getReturnsPolicy',
  'refreshCheckoutProducts',
  'getQuickPicks',
  'getCheckoutDraft',
  'saveCheckoutDraft',
  'getSale',
  'listSales',
  'getPharmacyProfile',
  'getClockStatus',
  'getCurrentShift',
  'listPrintJobs',
  'resolveUncertainPrint',
];
/** Handled by `local` (this PC): app info, devices, licence. */
const LOCAL: IpcMethod[] = [
  'getAppInfo',
  'getDeviceStatus',
  'getLicenseStatus',
  'activateLicenseOnline',
  'createActivationRequest',
  'importLicense',
  'requestLicenseTransfer',
  'refreshLicense',
  // The reference catalogue is shipped with every installer: browsed locally (linking needs the
  // main counter's records and is refused here).
  'getReferenceStatus',
  'searchReference',
  'getReferenceMedicine',
  'linkReferencePack',
  // Updates are per computer: never forwarded to the main counter. Not yet available on a
  // counter PC only when its local trust and branch coordination are verified (M7A).
  'getUpdateStatus',
  'checkForUpdates',
  'downloadUpdate',
  'installUpdate',
  'verifyOfflineUpdate',
  'openMaintenanceWindow',
  'closeMaintenanceWindow',
];

const FORMAT = {
  paperWidthMm: 80 as const,
  printableWidthMm: 72,
  marginTopMm: 2,
  marginRightMm: 0,
  marginBottomMm: 4,
  marginLeftMm: 0,
  fontSize: 'normal' as const,
};

export function createClientHandlers(o: {
  session: CounterSession;
  config: () => ClientConfig;
  saveConfig: (c: ClientConfig) => void;
  local: IpcHandlers;
  printer: PrinterDriver;
  activity?: (delta: number, saleId?: string, unknown?: boolean) => void;
}): IpcHandlers {
  const { session } = o;
  const elsewhere = (): never => {
    const c = o.config();
    throw new AppError(
      'UNAVAILABLE',
      `This PC is ${c.counterName} of ${c.branchName}. This is done on the main counter, which keeps the branch records.`,
    );
  };

  /** Prints on THIS counter's printer; the branch records the attempt and its result. */
  const printHere = async (method: string, input: unknown): Promise<PrintJobView> => {
    const start = await session.safe<{
      ticket: string | null;
      request: PrintRequest | null;
      job: PrintJobView | null;
    }>(method, input);
    if (!start.ticket || !start.request) return start.job!;
    const name = o.config().printerName;
    let result: DriverResult;
    if (!name)
      result = {
        ok: false,
        code: 'invalid_settings',
        message:
          'No receipt printer is chosen for this counter. An administrator chooses it in Settings › Receipt printer.',
      };
    else {
      try {
        result = await o.printer.print({ ...start.request, printerName: name });
      } catch (e) {
        result = {
          ok: false,
          code: 'driver_error',
          message: e instanceof Error ? e.message : 'Printing failed.',
        };
      }
    }
    return (
      await session.safe<{ job: PrintJobView }>('printFinish', { ticket: start.ticket, result })
    ).job;
  };

  const handlers: Partial<IpcHandlers> = {
    getDatabaseStatus: () => {
      const c = o.config();
      return {
        state: 'remote' as const,
        path: null,
        mainAddress: `${c.address}:${c.port}`,
        branchName: c.branchName,
        counterName: c.counterName,
      };
    },
    getSyncStatus: () => o.local.getSyncStatus(undefined as never, undefined as never),
    getAuthState: () => ({ needsSetup: false, session: session.current() }),
    signIn: (input) => session.signIn(input),
    signOut: async () => {
      await session.signOut();
      return { ok: true as const };
    },
    discardCheckoutDraft: async (input) => {
      await session.safe('discardCheckoutDraft', input);
      return { ok: true as const };
    },
    completeSale: async (input) => {
      const sale = await session.completeSale(input);
      // Print only after the sale is saved; a print problem never affects the sale.
      if (!sale.alreadyCompleted)
        void printHere('printSaleStart', { saleId: sale.id }).catch((e: unknown) =>
          console.error('[lan] receipt print failed:', e),
        );
      return sale as SaleDetail;
    },
    completeReturn: async (input) => {
      // Retried with the same request id, so a lost answer can never refund twice.
      const detail = (await session.safe(
        'completeReturn',
        input,
        `ret-${input.returnId}`,
      )) as ReturnDetail;
      if (!detail.alreadyCompleted)
        void printHere('printJobStart', { jobId: detail.printJob.id }).catch((e: unknown) =>
          console.error('[lan] return receipt print failed:', e),
        );
      return detail;
    },
    openShift: (input) => session.safe('openShift', input, randomUUID()),
    closeShift: (input) => session.safe('closeShift', input, randomUUID()),
    printJob: (input) => printHere('printJobStart', input),
    reprintSale: (input) => printHere('reprintStart', input),
    getBranchConnection: () => session.ping(),
    joinBranch: () => {
      throw new AppError('CONFLICT', 'This PC is already a counter of a branch.');
    },
    getPrinterSetup: async () => {
      const name = o.config().printerName;
      let installed: Awaited<ReturnType<PrinterDriver['listPrinters']>> = [];
      let listError: string | null = null;
      try {
        installed = await o.printer.listPrinters();
      } catch {
        listError = 'Windows did not return the list of printers.';
      }
      const missing = !!name && !installed.some((p) => p.name === name);
      return {
        settings: { printerName: name, format: FORMAT, autoPrint: true },
        driverMode: o.printer.mode,
        installed,
        listError,
        selectedMissing: missing,
        lastTest: null,
        confirmation: null,
        health: name
          ? missing
            ? {
                state: 'error' as const,
                label: 'Printer missing',
                detail: `"${name}" is not installed on this PC.`,
              }
            : {
                state: 'unverified' as const,
                label: name,
                detail: 'Receipts of this counter print here. Layout comes from the main counter.',
              }
          : {
              state: 'not_configured' as const,
              label: 'No printer chosen',
              detail: 'Choose this counter’s receipt printer.',
            },
      };
    },
    savePrinterSettings: (input) => {
      // Only the printer is chosen per counter; the receipt layout is the branch's (main counter).
      o.saveConfig({ ...o.config(), printerName: input.printerName });
      return handlers.getPrinterSetup!(undefined as never, undefined as never);
    },
  };
  for (const m of REMOTE)
    (handlers as Record<string, unknown>)[m] = (input: unknown) => session.safe(m, input);
  for (const m of LOCAL) (handlers as Record<string, unknown>)[m] = o.local[m];

  const all = {} as Record<string, unknown>;
  for (const m of Object.keys(IPC_METHODS) as IpcMethod[]) all[m] = handlers[m] ?? elsewhere;
  for (const method of ['completeSale', 'completeReturn', 'printJob', 'reprintSale'] as const) {
    const fn = all[method] as (input: { saleId?: string }, ctx: unknown) => Promise<unknown>;
    all[method] = async (input: { saleId?: string }, ctx: unknown) => {
      const id =
        method === 'completeSale' || method === 'completeReturn'
          ? ((input as { saleId?: string; returnId?: string }).returnId ?? input.saleId)
          : undefined;
      o.activity?.(1, id);
      let unknown = false;
      try {
        return await fn(input, ctx);
      } catch (e) {
        unknown =
          e instanceof AppError && (e.code === 'OUTCOME_UNKNOWN' || e.code === 'UNAVAILABLE');
        throw e;
      } finally {
        o.activity?.(-1, id, unknown);
      }
    };
  }
  return all as IpcHandlers;
}
