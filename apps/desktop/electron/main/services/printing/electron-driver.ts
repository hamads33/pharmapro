import { DISPLAY_NAME } from '../../../../brand';
import { BrowserWindow } from 'electron';
import type { WebContents } from 'electron';
import type { InstalledPrinter } from '@pharmapro/contracts';
import type { DriverResult, PrinterDriver, PrintRequest } from './driver';

const MM_PER_PX = 25.4 / 96;

/**
 * Prints through the installed Windows printer driver (e.g. Xprinter XP-T80Q "80mm Series"
 * driver) using Chromium's printing in a hidden, sandboxed window. The renderer never touches
 * this: it only calls IPC methods. NOT VERIFIED on Windows or with the real XP-T80Q yet.
 *
 * Why the driver and not raw ESC/POS: raw ESC/POS on Windows needs a native spooler binding
 * (WritePrinter on a RAW queue) or a direct USB/serial handle, i.e. a native addon per Electron
 * ABI. The driver path needs no native code, renders Unicode text and lets Windows handle the
 * cutter/feeds configured in the driver preferences. ESC/POS stays an option (DECISIONS D-05a).
 */
export class ElectronPrinterDriver implements PrinterDriver {
  readonly mode = 'windows_driver' as const;

  /** Any live WebContents can enumerate printers; the app's main window is used. */
  constructor(private readonly probe: () => WebContents | null) {}

  async listPrinters(): Promise<InstalledPrinter[]> {
    const contents = this.probe();
    if (!contents) throw new Error('The app window is not ready yet.');
    const list = await contents.getPrintersAsync();
    return list.map((p) => {
      const o = (p.options ?? {}) as Record<string, string>;
      return {
        name: p.name,
        displayName: p.displayName || p.name,
        // Electron 38 no longer reports the OS default printer or a status code. Only CUPS
        // (Linux/macOS) exposes a state option; Windows reports nothing reliable here.
        isDefault: false,
        reportedStatus:
          o['printer-state-reasons'] && o['printer-state-reasons'] !== 'none'
            ? o['printer-state-reasons']
            : null,
        simulated: false,
      };
    });
  }

  /**
   * Loads the receipt into a hidden, sandboxed window, measures its height and runs `fn` with a
   * page size of exactly paper width × content height (+10 mm feed allowance): one continuous page, no breaks,
   * a short feed allowance for Chromium print-layout rounding. Roll printers feed only what is printed; the driver's cut follows the page.
   */
  private async withReceiptPage<T>(
    html: string,
    paperWidthMm: number,
    fn: (
      contents: WebContents,
      page: { widthMicrons: number; heightMicrons: number },
    ) => Promise<T>,
  ): Promise<T | { renderError: string }> {
    const win = new BrowserWindow({
      show: false,
      title: DISPLAY_NAME,
      width: Math.floor(paperWidthMm / MM_PER_PX),
      height: 1200,
      useContentSize: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        javascript: true, // only to measure the height below; the receipt page has no scripts
        webSecurity: true,
        spellcheck: false,
      },
    });
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (e) => e.preventDefault());
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const heightPx = Number(
        await win.webContents.executeJavaScript(
          `(async () => { await document.fonts.ready; await Promise.all(Array.from(document.images, image => image.decode().catch(() => {}))); return Math.ceil(Math.max(document.documentElement.getBoundingClientRect().height, document.body.scrollHeight)); })()`,
          true,
        ),
      );
      if (!Number.isFinite(heightPx) || heightPx <= 0) return { renderError: 'empty receipt' };
      return await fn(win.webContents, {
        widthMicrons: paperWidthMm * 1000,
        heightMicrons: Math.ceil(heightPx * MM_PER_PX * 1000) + 10000,
      });
    } catch (error) {
      return { renderError: error instanceof Error ? error.message : String(error) };
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  }

  async print(request: PrintRequest): Promise<DriverResult> {
    // Never let Chromium fall back to the default printer for an unknown/empty name.
    const installed = await this.listPrinters().catch(() => []);
    if (!request.printerName || !installed.some((p) => p.name === request.printerName))
      return { ok: false, code: 'printer_not_found', message: request.printerName };

    const result = await this.withReceiptPage(
      request.html,
      request.format.paperWidthMm,
      (contents, page) =>
        new Promise<{ success: boolean; reason: string }>((resolve) => {
          contents.print(
            {
              silent: true,
              deviceName: request.printerName,
              printBackground: true,
              color: false,
              landscape: false,
              copies: 1,
              scaleFactor: 100,
              margins: { marginType: 'none' },
              pageSize: { width: page.widthMicrons, height: page.heightMicrons },
            },
            (success, reason) => resolve({ success, reason }),
          );
        }),
    );
    if ('renderError' in result)
      return { ok: false, code: 'render_error', message: result.renderError };
    if (result.success) return { ok: true };
    const reason = result.reason || 'unknown';
    if (/cancel/i.test(reason)) return { ok: false, code: 'cancelled', message: reason };
    if (/invalid/i.test(reason)) return { ok: false, code: 'invalid_settings', message: reason };
    return { ok: false, code: 'driver_error', message: reason };
  }

  /**
   * Same page preparation as `print`, rendered to PDF instead of a printer. Used by the review
   * tests to inspect Chromium's real print layout (page count, wrapping) without hardware.
   */
  async renderPdf(html: string, paperWidthMm: number): Promise<Buffer> {
    const result = await this.withReceiptPage(html, paperWidthMm, (contents, page) =>
      contents.printToPDF({
        printBackground: true,
        margins: { marginType: 'none' },
        preferCSSPageSize: false,
        pageSize: { width: page.widthMicrons / 25_400, height: page.heightMicrons / 25_400 },
      }),
    );
    if ('renderError' in result) throw new Error(result.renderError);
    return result;
  }
}
