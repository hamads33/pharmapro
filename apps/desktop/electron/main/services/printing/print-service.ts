import type {
  IpcParsedInput,
  PharmacyProfileInput,
  PrinterSettingsInput,
  PrinterSetup,
  PrintJobList,
  PrintJobView,
  PrintOutcomeView,
  ReceiptPreview,
} from '@pharmapro/contracts';
import QRCode from 'qrcode';
import {
  DEFAULT_RECEIPT_DESIGN,
  receiptHtml,
  receiptQrText,
  returnReceiptHtml,
  sampleReceiptData,
} from '@pharmapro/domain';
import type {
  ReceiptData,
  ReceiptFormat,
  ReceiptItem,
  ReceiptExtras,
  ReceiptPharmacy,
  ReturnReceiptData,
} from '@pharmapro/domain';
import { all, one, run, transaction } from '../../db/query';
import type { LocalDatabase } from '../../db/sqlite';
import { AppError, notFound } from '../../errors';
import { writeAudit } from '../audit';
import type { ActionContext } from '../context';
import { readBranding } from '../branding';
import { readProfile, toReceiptPharmacy } from '../profile';
import { DRIVER_MESSAGES } from './driver';
import type { DriverErrorCode, DriverResult, PrinterDriver, PrintRequest } from './driver';

/** Receipt document frozen into print_jobs.payload by the sale transaction. */
interface StoredReceipt {
  receiptNumber: string;
  issuedAtUtc: string;
  cashierName: string;
  lines: ReceiptItem[];
  subtotalPaisa: number;
  discountPaisa?: number;
  taxPaisa?: number;
  totalPaisa: number;
  paymentMethod: 'cash';
  tenderedPaisa: number;
  changePaisa: number;
  customerName?: string;
  onAccountPaisa?: number;
  /** Present for sales made since M2B-1; older sales use the current profile. */
  pharmacy?: ReceiptPharmacy | null;
}

interface JobRow {
  id: string;
  kind: PrintJobView['kind'];
  sale_id: string;
  return_id: string | null;
  copy_number: number;
  status: PrintJobView['status'];
  attempts: number;
  last_error: string | null;
  last_error_code: string | null;
  payload: string;
  requested_by: string | null;
  printer_name: string | null;
  created_at: string;
  completed_at: string | null;
  receipt_no: string;
  requested_by_name: string | null;
  simulated: number | null;
}

interface SettingsRow {
  printer_name: string | null;
  paper_width_mm: 58 | 80;
  printable_width_mm: number;
  margin_top_mm: number;
  margin_right_mm: number;
  margin_bottom_mm: number;
  margin_left_mm: number;
  font_size: 'normal' | 'large';
  receipt_design: string | null;
  auto_print: number;
  last_test_at: string | null;
  last_test_outcome: 'completed' | 'failed' | 'uncertain' | null;
  last_test_message: string | null;
  last_test_simulated: number | null;
  confirmed_at: string | null;
  confirmed_by_name: string | null;
  confirmed_printer: string | null;
}

export interface PrintServiceOptions {
  now?: () => Date;
  /** How long to wait for the driver before the outcome is recorded as uncertain. */
  timeoutMs?: number;
  log?: (message: string, error?: unknown) => void;
}

type Outcome = 'completed' | 'failed' | 'uncertain';

/** receipt_no is the document's own number: the return number for return receipts. */
const JOB_SELECT = `SELECT j.*, coalesce(r.return_no, s.receipt_no) AS receipt_no, u.display_name AS requested_by_name,
  (SELECT a.simulated FROM print_attempts a WHERE a.job_id = j.id ORDER BY a.attempt_no DESC LIMIT 1) AS simulated
  FROM print_jobs j JOIN sales s ON s.id = j.sale_id LEFT JOIN returns r ON r.id = j.return_id
  LEFT JOIN users u ON u.id = j.requested_by`;

const isReturnJob = (kind: PrintJobView['kind']): boolean =>
  kind === 'return_receipt' || kind === 'return_reprint';

const INTERRUPTED =
  'The app stopped while this receipt was being sent to the printer, so it may or may not have printed. Check the paper, then choose "It printed" or "It did not print".';

/**
 * Receipt printing after commit (PRD PRT-01…PRT-06, invariant 5). Lifecycle per job:
 *
 *   pending ──claim──▶ processing ──driver ok──▶ completed
 *      ▲                   │ driver error ──▶ failed ──(person retries)──▶ processing
 *      │                   │ timeout / app stopped ──▶ uncertain ──(person decides)──▶ completed | failed
 *
 * - The claim is committed BEFORE the driver is called, and the result in a separate transaction
 *   afterwards. A crash in between leaves `processing`, which startup turns into `uncertain`:
 *   paper may have printed, so nothing is retried without a person deciding (no silent duplicates).
 * - Failed jobs are never retried automatically either; a cashier presses Print again.
 * - Reprints are new jobs carrying the original frozen payload, marked "REPRINT · COPY n".
 * - Nothing here writes to sales, payments or stock (those tables are immutable anyway).
 * - Driver calls are serialised: one receipt at a time to the one counter printer.
 */
export class PrintService {
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly log: (message: string, error?: unknown) => void;
  /** Jobs queued or being printed by THIS process. Anything else in `processing` is stale. */
  private readonly inFlight = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly db: LocalDatabase,
    private readonly driver: PrinterDriver,
    options: PrintServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.timeoutMs = options.timeoutMs ?? 45_000;
    this.log = options.log ?? ((m, e) => console.error(`[print] ${m}`, e ?? ''));
  }

  // ---------------------------------------------------------------------------------------------
  // Recovery
  // ---------------------------------------------------------------------------------------------

  /**
   * Run at startup (and lazily before queue operations): any job left `processing` by a previous
   * run (or by a failed result write) becomes `uncertain`. Returns how many were changed.
   */
  recoverInterrupted(): number {
    const stale = all<{ id: string }>(
      this.db,
      "SELECT id FROM print_jobs WHERE status = 'processing'",
    ).filter((j) => !this.inFlight.has(j.id));
    if (stale.length === 0) return 0;
    const at = this.now().toISOString();
    transaction(this.db, () => {
      for (const { id } of stale) {
        run(
          this.db,
          `UPDATE print_jobs SET status = 'uncertain', last_error = ?, last_error_code = 'interrupted', updated_at = ?
            WHERE id = ? AND status = 'processing'`,
          INTERRUPTED,
          at,
          id,
        );
        run(
          this.db,
          `UPDATE print_attempts SET finished_at = ?, outcome = 'uncertain', error_code = 'interrupted', error_message = ?
            WHERE job_id = ? AND outcome IS NULL`,
          at,
          'App stopped before the result was recorded',
          id,
        );
      }
    });
    return stale.length;
  }

  // ---------------------------------------------------------------------------------------------
  // Settings, setup, health
  // ---------------------------------------------------------------------------------------------

  private settingsRow(): SettingsRow {
    return one<SettingsRow>(
      this.db,
      `SELECT p.*, u.display_name AS confirmed_by_name FROM printer_settings p
         LEFT JOIN users u ON u.id = p.confirmed_by WHERE p.id = 1`,
    )!;
  }

  static formatOf(r: SettingsRow): ReceiptFormat {
    return {
      paperWidthMm: r.paper_width_mm,
      printableWidthMm: r.printable_width_mm,
      marginTopMm: r.margin_top_mm,
      marginRightMm: r.margin_right_mm,
      marginBottomMm: r.margin_bottom_mm,
      marginLeftMm: r.margin_left_mm,
      fontSize: r.font_size,
      ...(r.receipt_design
        ? { design: { ...DEFAULT_RECEIPT_DESIGN, ...(JSON.parse(r.receipt_design) as object) } }
        : {}),
    };
  }

  settings(): PrinterSettingsInput {
    const r = this.settingsRow();
    return {
      printerName: r.printer_name,
      format: PrintService.formatOf(r),
      autoPrint: r.auto_print === 1,
    };
  }

  saveSettings(ctx: ActionContext, input: PrinterSettingsInput): void {
    transaction(this.db, () => {
      const before = this.settings();
      const f = input.format;
      run(
        this.db,
        `UPDATE printer_settings SET printer_name = ?, paper_width_mm = ?, printable_width_mm = ?, margin_top_mm = ?,
           margin_right_mm = ?, margin_bottom_mm = ?, margin_left_mm = ?, font_size = ?, receipt_design = ?, auto_print = ?,
           updated_at = ?, updated_by = ? WHERE id = 1`,
        input.printerName,
        f.paperWidthMm,
        f.printableWidthMm,
        f.marginTopMm,
        f.marginRightMm,
        f.marginBottomMm,
        f.marginLeftMm,
        f.fontSize,
        f.design ? JSON.stringify(f.design) : null,
        input.autoPrint,
        ctx.now.toISOString(),
        ctx.actor.id,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'printer.settings',
        entityType: 'printer_settings',
        summary: `Receipt printer settings saved (${input.printerName ?? 'no printer'}, ${f.paperWidthMm} mm paper)`,
        details: { before, after: input },
        at: ctx.now,
      });
    });
  }

  private async installed(): Promise<{ list: PrinterSetup['installed']; error: string | null }> {
    try {
      return { list: await this.driver.listPrinters(), error: null };
    } catch (error) {
      this.log('listing printers failed', error);
      return {
        list: [],
        error:
          'Windows did not return the list of installed printers. Restart the app; if it repeats, check the Windows print spooler service.',
      };
    }
  }

  async setup(): Promise<PrinterSetup> {
    const r = this.settingsRow();
    const { list, error } = await this.installed();
    return {
      settings: this.settings(),
      driverMode: this.driver.mode,
      installed: list,
      listError: error,
      selectedMissing:
        r.printer_name !== null && error === null && !list.some((p) => p.name === r.printer_name),
      lastTest:
        r.last_test_at && r.last_test_outcome
          ? {
              at: r.last_test_at,
              outcome: r.last_test_outcome,
              message: r.last_test_message,
              simulated: r.last_test_simulated === 1,
            }
          : null,
      confirmation:
        r.confirmed_at && r.confirmed_printer
          ? {
              at: r.confirmed_at,
              byName: r.confirmed_by_name ?? 'unknown',
              printerName: r.confirmed_printer,
            }
          : null,
      health: await this.health(),
    };
  }

  /**
   * Status for the top bar and Settings. A saved printer name is never reported as "connected":
   * the app cannot see paper, cover or cable. A confirmed test or a receipt accepted by
   * Windows on the selected printer provides evidence of readiness.
   */
  async health(): Promise<PrinterSetup['health']> {
    const r = this.settingsRow();
    const name = r.printer_name;
    if (!name)
      return {
        state: 'not_configured',
        label: 'Printer not set up',
        detail: DRIVER_MESSAGES.not_configured,
      };
    const attention = one<{ failed: number; uncertain: number }>(
      this.db,
      `SELECT sum(status = 'failed') AS failed, sum(status = 'uncertain') AS uncertain FROM print_jobs`,
    )!;
    if (this.driver.mode === 'simulated')
      return {
        state: 'unverified',
        label: 'Simulated printer',
        detail:
          'Test mode: receipts go to a simulated printer and nothing is printed on paper. Never used in an installed app.',
      };
    const { list, error } = await this.installed();
    if (error) return { state: 'error', label: 'Printer list unavailable', detail: error };
    if (!list.some((p) => p.name === name))
      return {
        state: 'error',
        label: 'Printer not found',
        detail: `"${name}" is not installed in Windows. ${DRIVER_MESSAGES.printer_not_found}`,
      };
    if ((attention.uncertain ?? 0) > 0)
      return {
        state: 'error',
        label: 'Check last receipt',
        detail: `${attention.uncertain} receipt(s) may or may not have printed. Open Sales history to decide.`,
      };
    const last = one<{ outcome: Outcome; finished_at: string }>(
      this.db,
      `SELECT outcome, finished_at FROM print_attempts
        WHERE simulated = 0 AND printer_name = ? AND outcome IS NOT NULL ORDER BY id DESC LIMIT 1`,
      name,
    );
    if (last?.outcome === 'failed')
      return {
        state: 'error',
        label: 'Last print failed',
        detail:
          `The last receipt could not be printed on "${name}". ${(attention.failed ?? 0) > 0 ? `${attention.failed} receipt(s) waiting to be printed again.` : ''}`.trim(),
      };
    const confirmed = r.confirmed_at && r.confirmed_printer === name;
    if (confirmed && (last?.outcome === 'completed' || !last))
      return {
        state: 'ready',
        label: 'Printer test confirmed',
        detail: `A test receipt on "${name}" was confirmed by ${r.confirmed_by_name ?? 'an administrator'}. Windows accepted the last receipt. The app cannot see paper or cover status.`,
      };
    if (last?.outcome === 'completed' && (!r.last_test_at || last.finished_at > r.last_test_at))
      return {
        state: 'ready',
        label: 'Receipt accepted',
        detail: `Windows accepted the last receipt for "${name}". Check the printer for paper output.`,
      };
    return {
      state: 'unverified',
      label: 'Printer not verified',
      detail: `"${name}" is installed in Windows, but nobody has confirmed a test receipt printed correctly yet.`,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Receipt rendering
  // ---------------------------------------------------------------------------------------------

  private copyOf(job: JobRow): ReceiptData['copy'] & ReturnReceiptData['copy'] {
    return job.copy_number > 1
      ? {
          kind: 'reprint',
          copyNumber: job.copy_number,
          reprintedAtUtc: job.created_at,
          reprintedBy: job.requested_by_name ?? 'unknown',
        }
      : { kind: 'original' };
  }

  /** The frozen document of any job (sale or return receipt) rendered for the paper. */
  private documentHtml(job: JobRow, format: ReceiptFormat): string {
    if (isReturnJob(job.kind)) {
      const doc = JSON.parse(job.payload) as Omit<ReturnReceiptData, 'copy'>;
      return returnReceiptHtml({ ...doc, copy: this.copyOf(job) }, format);
    }
    const data = this.receiptData(job);
    return receiptHtml(data, format, this.extras(data, format));
  }

  /** Logo and QR code for the receipt designer (only computed when the design asks for them). */
  private extras(data: ReceiptData, format: ReceiptFormat): ReceiptExtras {
    const d = format.design;
    if (!d) return {};
    return {
      logoDataUrl: d.showLogo ? readBranding(this.db).logo : null,
      qrSvg: d.showQr ? qrSvg(receiptQrText(data)) : null,
    };
  }

  private receiptData(job: JobRow): ReceiptData {
    const doc = JSON.parse(job.payload) as StoredReceipt;
    return {
      receiptNumber: doc.receiptNumber,
      issuedAtUtc: doc.issuedAtUtc,
      cashierName: doc.cashierName,
      items: doc.lines,
      subtotalPaisa: doc.subtotalPaisa,
      discountPaisa: doc.discountPaisa ?? 0,
      taxPaisa: doc.taxPaisa ?? 0,
      totalPaisa: doc.totalPaisa,
      paymentMethod: 'cash',
      tenderedPaisa: doc.tenderedPaisa,
      changePaisa: doc.changePaisa,
      customerName: doc.customerName ?? null,
      onAccountPaisa: doc.onAccountPaisa ?? 0,
      pharmacy: doc.pharmacy !== undefined ? doc.pharmacy : toReceiptPharmacy(readProfile(this.db)),
      copy: this.copyOf(job),
    };
  }

  preview(input: IpcParsedInput<'previewReceipt'>, actorName: string): ReceiptPreview {
    const format = input.format ?? this.settings().format;
    const pharmacy = input.profile
      ? toReceiptPharmacy(input.profile as PharmacyProfileInput)
      : toReceiptPharmacy(readProfile(this.db));
    let data: ReceiptData;
    if (input.source.kind === 'sample') {
      data = sampleReceiptData(pharmacy, this.now().toISOString(), actorName);
    } else {
      const job = one<JobRow>(
        this.db,
        `${JOB_SELECT} WHERE j.sale_id = ? AND j.return_id IS NULL AND j.copy_number = 1`,
        input.source.saleId,
      );
      if (!job) throw notFound('Sale');
      data = this.receiptData(job);
      if (input.profile) data = { ...data, pharmacy };
    }
    return {
      html: receiptHtml(data, format, this.extras(data, format)),
      paperWidthMm: format.paperWidthMm,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Driver calls (serialised, with timeout)
  // ---------------------------------------------------------------------------------------------

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task, task);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async callDriver(
    request: PrintRequest,
  ): Promise<DriverResult | { ok: false; code: 'timeout' }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<{ ok: false; code: 'timeout' }>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, code: 'timeout' }), this.timeoutMs);
    });
    try {
      return await Promise.race([
        this.driver.print(request).catch((error: unknown): DriverResult => ({
          ok: false,
          code: 'driver_error',
          message: error instanceof Error ? error.message : String(error),
        })),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  private static outcomeOf(result: DriverResult | { ok: false; code: 'timeout' }): {
    outcome: Outcome;
    code: DriverErrorCode | 'timeout' | null;
    message: string | null;
  } {
    if (result.ok) return { outcome: 'completed', code: null, message: null };
    // A timeout means we do not know whether paper came out.
    return {
      outcome: result.code === 'timeout' ? 'uncertain' : 'failed',
      code: result.code,
      message: DRIVER_MESSAGES[result.code],
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Jobs
  // ---------------------------------------------------------------------------------------------

  private jobRow(id: string): JobRow | undefined {
    return one<JobRow>(this.db, `${JOB_SELECT} WHERE j.id = ?`, id);
  }

  private view(r: JobRow): PrintJobView {
    return {
      id: r.id,
      saleId: r.sale_id,
      returnId: r.return_id,
      receiptNo: r.receipt_no,
      kind: r.kind,
      copyNumber: r.copy_number,
      status: r.status,
      attempts: r.attempts,
      lastError: r.last_error,
      lastErrorCode: r.last_error_code,
      printerName: r.printer_name,
      requestedByName: r.requested_by_name,
      createdAt: r.created_at,
      completedAt: r.completed_at,
      simulated: r.simulated === 1,
    };
  }

  getJob(id: string): PrintJobView {
    this.recoverInterrupted();
    const r = this.jobRow(id);
    if (!r) throw notFound('Print job');
    return this.view(r);
  }

  listJobs(input: IpcParsedInput<'listPrintJobs'>): PrintJobList {
    this.recoverInterrupted();
    const where: string[] = [];
    const params: string[] = [];
    if (input.returnId) {
      where.push('j.return_id = ?');
      params.push(input.returnId);
    } else if (input.saleId) {
      where.push('j.sale_id = ? AND j.return_id IS NULL');
      params.push(input.saleId);
    }
    if (input.filter === 'attention')
      where.push("j.status IN ('pending', 'processing', 'failed', 'uncertain')");
    const rows = all<JobRow>(
      this.db,
      `${JOB_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY j.created_at DESC, j.copy_number DESC LIMIT ?`,
      ...params,
      input.limit,
    );
    const c = one<{ pending: number; processing: number; failed: number; uncertain: number }>(
      this.db,
      `SELECT coalesce(sum(status = 'pending'), 0) AS pending, coalesce(sum(status = 'processing'), 0) AS processing,
              coalesce(sum(status = 'failed'), 0) AS failed, coalesce(sum(status = 'uncertain'), 0) AS uncertain
         FROM print_jobs`,
    )!;
    return { items: rows.map((r) => this.view(r)), counts: c };
  }

  /**
   * Prints one job now (first print, or a person's retry after a failure). Refuses jobs that
   * are completed (use Reprint), being printed, or uncertain (a person must check the paper).
   */
  async printJob(actorId: string | null, jobId: string): Promise<PrintJobView> {
    const settings = this.settings();
    if (!settings.printerName) throw new AppError('UNAVAILABLE', DRIVER_MESSAGES.not_configured);
    if (this.inFlight.has(jobId))
      throw new AppError('CONFLICT', 'This receipt is being printed right now.');
    this.recoverInterrupted();
    const existing = this.jobRow(jobId);
    if (!existing) throw notFound('Print job');
    this.assertPrintable(existing);

    this.inFlight.add(jobId);
    try {
      return await this.serial(async () => {
        const printerName = this.settings().printerName ?? settings.printerName!;
        // 1. Claim (committed before the driver is called).
        const claimedAt = this.now().toISOString();
        const attemptNo = transaction(this.db, () => {
          const changed = run(
            this.db,
            `UPDATE print_jobs SET status = 'processing', attempts = attempts + 1, printer_name = ?, updated_at = ?
              WHERE id = ? AND status IN ('pending', 'failed')`,
            printerName,
            claimedAt,
            jobId,
          ).changes;
          if (changed !== 1) {
            const now = this.jobRow(jobId)!;
            this.assertPrintable(now);
            throw new AppError('CONFLICT', 'This receipt cannot be printed right now.');
          }
          const n = one<{ attempts: number }>(
            this.db,
            'SELECT attempts FROM print_jobs WHERE id = ?',
            jobId,
          )!.attempts;
          run(
            this.db,
            `INSERT INTO print_attempts (job_id, attempt_no, printer_name, simulated, started_by, started_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            jobId,
            n,
            printerName,
            this.driver.mode === 'simulated',
            actorId,
            claimedAt,
          );
          return n;
        });

        // 2. Hand the frozen receipt to the driver (outside any transaction).
        const job = this.jobRow(jobId)!;
        const result = await this.callDriver({
          html: this.documentHtml(job, settings.format),
          printerName,
          format: settings.format,
          documentName: `${isReturnJob(job.kind) ? 'Return' : 'Receipt'} ${job.receipt_no}`,
        });
        const { outcome, code, message } = PrintService.outcomeOf(result);

        // 3. Record the result. If this write fails, the job stays `processing` and becomes
        //    `uncertain` (never silently retried).
        const at = this.now().toISOString();
        try {
          transaction(this.db, () => {
            run(
              this.db,
              `UPDATE print_jobs SET status = ?, last_error = ?, last_error_code = ?, updated_at = ?,
                 completed_at = CASE WHEN ? = 'completed' THEN ? ELSE completed_at END
               WHERE id = ? AND status = 'processing'`,
              outcome,
              message,
              code,
              at,
              outcome,
              at,
              jobId,
            );
            run(
              this.db,
              `UPDATE print_attempts SET finished_at = ?, outcome = ?, error_code = ?, error_message = ?
                WHERE job_id = ? AND attempt_no = ? AND outcome IS NULL`,
              at,
              outcome,
              code,
              result.ok ? null : 'message' in result ? result.message : 'timeout',
              jobId,
              attemptNo,
            );
          });
        } catch (error) {
          this.log(`recording the result of print job ${jobId} failed`, error);
          throw new AppError(
            'INTERNAL',
            'The receipt was sent to the printer but the result could not be saved. Check the paper before printing again.',
          );
        }
        return this.view(this.jobRow(jobId)!);
      });
    } finally {
      this.inFlight.delete(jobId);
    }
  }

  private assertPrintable(job: JobRow): void {
    switch (job.status) {
      case 'pending':
      case 'failed':
        return;
      case 'completed':
        throw new AppError(
          'CONFLICT',
          job.copy_number === 1
            ? 'This receipt was already sent to the printer. Use Reprint for another copy.'
            : 'This copy was already sent to the printer.',
        );
      case 'processing':
        throw new AppError('CONFLICT', 'This receipt is being printed right now.');
      case 'uncertain':
        throw new AppError('CONFLICT', INTERRUPTED);
      case 'cancelled':
        throw new AppError('CONFLICT', 'This print job was cancelled.');
    }
  }

  /** Right after a sale is saved: print the original receipt if auto-print is on. Never throws. */
  autoPrint(actorId: string, jobId: string): void {
    const s = this.settings();
    if (!s.autoPrint || !s.printerName) return;
    this.printJob(actorId, jobId).catch((error: unknown) => {
      if (!(error instanceof AppError && error.code === 'CONFLICT'))
        this.log(`automatic print of job ${jobId} failed`, error);
    });
  }

  /**
   * A new, visibly marked copy of the ORIGINAL receipt. Never creates or changes a sale.
   * Idempotent per requestId: repeating the request returns the same copy, never a second one.
   */
  async reprint(
    ctx: ActionContext,
    saleId: string,
    requestId: string,
    returnId: string | null = null,
  ): Promise<PrintJobView> {
    const kind = returnId ? 'return_reprint' : 'sale_reprint';
    if (!this.settings().printerName)
      throw new AppError('UNAVAILABLE', DRIVER_MESSAGES.not_configured);
    this.recoverInterrupted();
    const created = transaction(this.db, () => {
      const existing = one<{ sale_id: string; return_id: string | null; kind: string }>(
        this.db,
        'SELECT sale_id, return_id, kind FROM print_jobs WHERE id = ?',
        requestId,
      );
      if (existing) {
        if (
          existing.sale_id !== saleId ||
          existing.return_id !== returnId ||
          existing.kind !== kind
        )
          throw new AppError('CONFLICT', 'This request was already used for another receipt.');
        return false;
      }
      const original = one<JobRow>(
        this.db,
        `${JOB_SELECT} WHERE j.sale_id = ? AND j.return_id IS ? AND j.copy_number = 1`,
        saleId,
        returnId,
      );
      if (!original) throw notFound(returnId ? 'Return' : 'Sale');
      if (original.status === 'pending' || original.status === 'failed')
        throw new AppError(
          'CONFLICT',
          'The original receipt has not been printed yet. Use "Print receipt" instead of a reprint.',
        );
      if (original.status === 'processing')
        throw new AppError('CONFLICT', 'The original receipt is being printed right now.');
      if (original.status === 'uncertain') throw new AppError('CONFLICT', INTERRUPTED);
      const copy =
        one<{ n: number }>(
          this.db,
          'SELECT max(copy_number) AS n FROM print_jobs WHERE sale_id = ? AND return_id IS ?',
          saleId,
          returnId,
        )!.n + 1;
      const at = ctx.now.toISOString();
      run(
        this.db,
        `INSERT INTO print_jobs (id, kind, sale_id, return_id, copy_number, status, attempts, payload, requested_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?)`,
        requestId,
        kind,
        saleId,
        returnId,
        copy,
        original.payload,
        ctx.actor.id,
        at,
        at,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: returnId ? 'return_receipt.reprint' : 'receipt.reprint',
        entityType: returnId ? 'return' : 'sale',
        entityId: returnId ?? saleId,
        summary: `Reprint requested for ${returnId ? 'return' : 'receipt'} ${original.receipt_no} (copy ${copy})`,
        details: { jobId: requestId, copyNumber: copy },
        at: ctx.now,
      });
      return true;
    });
    const job = this.jobRow(requestId)!;
    if (!created && job.status !== 'pending') return this.view(job);
    if (!created && this.inFlight.has(requestId)) return this.view(job);
    return this.printJob(ctx.actor.id, requestId);
  }

  /** A person checked the printer after an interrupted print and says what happened. */
  resolveUncertain(
    ctx: ActionContext,
    jobId: string,
    resolution: 'printed' | 'not_printed',
  ): PrintJobView {
    this.recoverInterrupted();
    transaction(this.db, () => {
      const job = this.jobRow(jobId);
      if (!job) throw notFound('Print job');
      if (job.status !== 'uncertain')
        throw new AppError('CONFLICT', 'This receipt is not waiting for a check any more.');
      const at = ctx.now.toISOString();
      if (resolution === 'printed')
        run(
          this.db,
          `UPDATE print_jobs SET status = 'completed', completed_at = ?, last_error = NULL,
             last_error_code = 'confirmed_printed', updated_at = ? WHERE id = ?`,
          at,
          at,
          jobId,
        );
      else
        run(
          this.db,
          `UPDATE print_jobs SET status = 'failed', last_error = ?, last_error_code = 'confirmed_not_printed',
             updated_at = ? WHERE id = ?`,
          `Checked by ${ctx.actor.displayName}: it did not print. Print it again when ready.`,
          at,
          jobId,
        );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: resolution === 'printed' ? 'receipt.print_confirmed' : 'receipt.print_not_printed',
        entityType: job.return_id ? 'return' : 'sale',
        entityId: job.return_id ?? job.sale_id,
        summary: `Receipt ${job.receipt_no}${job.copy_number > 1 ? ` (copy ${job.copy_number})` : ''}: interrupted print checked — ${resolution === 'printed' ? 'it printed' : 'it did not print'}`,
        details: { jobId },
        at: ctx.now,
      });
    });
    return this.view(this.jobRow(jobId)!);
  }

  // ---------------------------------------------------------------------------------------------
  // Test print (admin)
  // ---------------------------------------------------------------------------------------------

  async testPrint(ctx: ActionContext): Promise<PrintOutcomeView> {
    const settings = this.settings();
    if (!settings.printerName) throw new AppError('UNAVAILABLE', DRIVER_MESSAGES.not_configured);
    const printerName = settings.printerName;
    const data = sampleReceiptData(
      toReceiptPharmacy(readProfile(this.db)),
      ctx.now.toISOString(),
      ctx.actor.displayName,
    );
    const result = await this.serial(() =>
      this.callDriver({
        html: receiptHtml(data, settings.format, this.extras(data, settings.format)),
        printerName,
        format: settings.format,
        documentName: 'Behtreen POS test receipt',
      }),
    );
    const { outcome, code, message } = PrintService.outcomeOf(result);
    const simulated = this.driver.mode === 'simulated';
    transaction(this.db, () => {
      run(
        this.db,
        `UPDATE printer_settings SET last_test_at = ?, last_test_outcome = ?, last_test_message = ?, last_test_simulated = ?
          WHERE id = 1`,
        this.now().toISOString(),
        outcome,
        message,
        simulated,
      );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'printer.test',
        entityType: 'printer_settings',
        summary: `Test receipt to "${printerName}": ${outcome === 'completed' ? 'accepted by the driver' : outcome}${simulated ? ' (simulated printer)' : ''}`,
        details: { code, simulated },
        at: ctx.now,
      });
    });
    return { outcome, message, errorCode: code, printerName, simulated };
  }

  /** The administrator states whether the test receipt physically came out correctly. */
  confirmTest(ctx: ActionContext, printedCorrectly: boolean, note: string): void {
    const s = this.settingsRow();
    if (!s.printer_name || !s.last_test_at)
      throw new AppError('CONFLICT', 'Print a test receipt first.');
    if (printedCorrectly && s.last_test_simulated === 1)
      throw new AppError(
        'CONFLICT',
        'The last test went to the simulated printer, so nothing could be checked on paper.',
      );
    transaction(this.db, () => {
      if (printedCorrectly)
        run(
          this.db,
          'UPDATE printer_settings SET confirmed_at = ?, confirmed_by = ?, confirmed_printer = ? WHERE id = 1',
          ctx.now.toISOString(),
          ctx.actor.id,
          s.printer_name,
        );
      else
        run(
          this.db,
          'UPDATE printer_settings SET confirmed_at = NULL, confirmed_by = NULL, confirmed_printer = NULL WHERE id = 1',
        );
      writeAudit(this.db, {
        userId: ctx.actor.id,
        action: 'printer.test_checked',
        entityType: 'printer_settings',
        summary: printedCorrectly
          ? `Confirmed the test receipt printed correctly on "${s.printer_name}"`
          : `Reported the test receipt did NOT print correctly on "${s.printer_name}"`,
        details: { note },
        at: ctx.now,
      });
    });
  }
}

/** QR code as a black-on-white SVG path (thermal heads print pure black only). */
function qrSvg(text: string): string {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  let path = '';
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) if (qr.modules.get(y, x)) path += `M${x + 2} ${y + 2}h1v1h-1z`;
  const v = n + 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${v} ${v}" shape-rendering="crispEdges"><rect width="${v}" height="${v}" fill="#fff"/><path fill="#000" d="${path}"/></svg>`;
}
