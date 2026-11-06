import { existsSync, readFileSync } from 'node:fs';
import type { InstallUpdateResult, OfflineUpdateResult, UpdatesView } from '@pharmapro/contracts';
import type { InstalledState } from '@pharmapro/licensing';
import type { UpdateService } from './update-service';

/** IPC-facing view of the update service (Settings › Updates). */
export class UpdatesController {
  constructor(
    private readonly svc: UpdateService,
    private readonly o: {
      installed: () => InstalledState;
      chooseInstaller: () => Promise<string | null>;
      warning: string | null;
    },
  ) {}

  view(): UpdatesView {
    const st = this.svc.current();
    const s = this.o.installed();
    const m =
      st.state === 'available' || st.state === 'downloading' || st.state === 'ready'
        ? st.manifest
        : null;
    const detail =
      st.state === 'disabled'
        ? st.reason
        : st.state === 'no_update'
          ? st.reason
          : st.state === 'failed'
            ? st.detail
            : this.o.warning;
    return {
      mode: this.svc.mode,
      state: st.state,
      detail,
      currentVersion: s.version,
      channel: s.channel,
      role: s.role,
      offered: m
        ? {
            version: m.version,
            channel: m.channel,
            notes: m.notes,
            size: m.artifact.size,
            rolloutPercent: m.rollout.percent,
          }
        : null,
      progress: st.state === 'downloading' ? { received: st.received, total: st.total } : null,
      publisher: st.state === 'ready' ? (st.publisher.subject ?? st.publisher.status) : null,
      blockers: st.state === 'ready' ? this.svc.installBlockers() : [],
      windowUntil: this.svc.windowEnd()?.toISOString() ?? null,
      history: this.svc.history(30),
    };
  }

  async check() {
    await this.svc.check();
    return this.view();
  }
  async download() {
    await this.svc.download();
    return this.view();
  }
  install(): Promise<InstallUpdateResult> {
    return this.svc.install();
  }
  async openWindow(minutes: number, by: string) {
    await this.svc.openMaintenanceWindow(minutes, by);
    return this.view();
  }
  async closeWindow(by: string) {
    await this.svc.closeMaintenanceWindow(by);
    return this.view();
  }

  /** USB package: PharmaPro-POS-Setup-X-x64.exe + PharmaPro-POS-Setup-X-x64.exe.manifest.json */
  async verifyOffline(): Promise<OfflineUpdateResult> {
    if (this.svc.mode === 'disabled')
      return { ok: false, detail: 'Updates are not enabled in this version.', version: null };
    const file = await this.o.chooseInstaller();
    if (!file) return { ok: false, detail: 'No file chosen.', version: null };
    const mf = `${file}.manifest.json`;
    if (!existsSync(mf))
      return {
        ok: false,
        detail: 'The signed release file (.manifest.json) must be next to the installer.',
        version: null,
      };
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(mf, 'utf8'));
    } catch {
      json = null;
    }
    const r = await this.svc.verifyOfflinePackage(json, file);
    return { ok: r.ok, detail: r.detail, version: r.manifest?.version ?? null };
  }
}
