> **Audit reconciliation — 2026-11-06:** This document retains its original milestone/design/runbook context and historical results. Current implementation/readiness claims are superseded by [authoritative status](IMPLEMENTATION_STATUS.md), [audit evidence](DOCUMENTATION_AUDIT_REPORT.md), [decisions](DECISION_REGISTER.md), and [release gate](FINAL_RELEASE_GATE.md). Legacy W IDs must be qualified by this document or their defining checklist; use the [master acceptance register](MASTER_ACCEPTANCE_REGISTER.md) for new evidence. Historical “not built”, “not run”, approvals and counts below are not fresh audit results.

# Windows installer identity (permanent)

## Root cause of "a newer build installs as another application"

We investigated: the electron-builder configs, NSIS GUID derivation in electron-builder 26.16.1 source, git history of `appId`/`productName`/`perMachine`, the Electron `userData` path, the single-instance lock and the CI workflow.

1. **Two editions with different identities (main cause).** Since commit `83d0351` (22 Oct 2026) CI builds two installers:
   - `PharmaPro-POS-Setup-…exe`: `appId pk.pharmapro.pos`, "PharmaPro POS", data in `%APPDATA%\PharmaPro POS`.
   - `PharmaPro-POS-TestData-Setup-…exe`: `appId pk.pharmapro.pos.testdata`, "PharmaPro POS Test Data", data in `%APPDATA%\PharmaPro POS Test Data`.

   They are deliberately separate, so test data can never touch a real pharmacy. Installing one after the other therefore gives **two Apps & Features entries, two shortcuts and two data folders**. This is not an upgrade failure; the test-data edition is a different program.

2. **Every build had the same version, `0.1.0`.** NSIS could not tell an upgrade from a reinstall, and nobody could tell which build was installed. It looked like "something else got installed".

3. **The upgrade identity was implicit.** The NSIS uninstall key (the GUID) is `UUID v5(appId)`. Any future edit to `appId` (for example, for branding) would silently create a second program.

What did **not** cause it: `appId`, `productName`, `perMachine: false` and the `%APPDATA%\PharmaPro POS` folder have not changed since M4B (`c0f205b`). Pharmacy branding (redesign) changes only the window title and icon, never the identity or the data folder.

## Fix (Phase 1)

| Item                      | Value (never change)                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| appId                     | `pk.pharmapro.pos`                                                                                   |
| NSIS GUID / uninstall key | `5eb4de3b-9a3c-5a8d-9166-d66654701095` (pinned; equals the value the existing installs already have) |
| productName / shortcut    | `PharmaPro POS`                                                                                      |
| Scope                     | per-user (`perMachine: false`, no elevation)                                                         |
| Data folder               | `%APPDATA%\PharmaPro POS` (never deleted on uninstall)                                               |
| Test-data edition         | `pk.pharmapro.pos.testdata`, GUID `897de84c-1292-5d01-9801-7a9e58a305a1` (separate, forever)         |

- Both GUIDs are pinned in the config. They were computed with electron-builder's own `UUID.v5`, so existing installations upgrade in place and **no migration is needed**.
- CI now stamps each build `0.1.<run number>`, so every build is newer than the last. The Windows installer version and Settings › Diagnostics show which build is installed.
- `electron/main/installer-identity.test.ts` fails if any identity value changes.
- One process only: `app.requestSingleInstanceLock()`. A second launch focuses the running window, and two PharmaPro processes never write the same database.

## Cleaning up a PC that has both editions

1. Decide which data is real. Normally that is `%APPDATA%\PharmaPro POS`; the test-data folder holds only test records.
2. In the test-data app, make a backup (Settings › Backup) if anything in it matters.
3. Uninstall **"PharmaPro POS Test Data"** from Apps & Features. Its data folder is kept; delete `%APPDATA%\PharmaPro POS Test Data` by hand only once you are sure.
4. Install the latest normal `PharmaPro-POS-Setup-0.1.N-x64.exe` over the existing "PharmaPro POS". The database, licence activation, printer settings and cloud pairing stay in `%APPDATA%\PharmaPro POS`.

The app never deletes any data folder automatically.

## Still to verify on real Windows (not doable on Linux CI)

- Install 0.1.N, then 0.1.N+1: a single Apps & Features entry, the version updated, shortcuts still working, data kept.
- Reinstall the same version; uninstall then reinstall (data kept); an installation interrupted midway.
- Installing over a PC that already has both editions.

## Re-check (Phase 2)

- Re-read against `electron-builder.yml` and electron-builder 26.16.1 `NsisTarget`: the uninstall registry key is `options.guid || UUID.v5(appId, 50e065bc-…)`. Our pinned `guid` equals the derived value (computed with electron-builder's own `UUID.v5`), so builds made before and after the pin share one uninstall key.
- `perMachine: false` and `allowElevation: false`: the key is under HKCU, so per-user installs upgrade per-user installs.
- `allowToChangeInstallationDirectory: true` does not change the key (the NSIS uninstaller of the previous version runs first).
- **Unverified (needs a Windows PC):** all items in IMPLEMENTATION_STATUS.md › Windows checks. Linux CI cannot run the NSIS installer.

## Correction (Phase 2)

- The Phase 1 version stamp did **not** take effect: run 28 still built `PharmaPro-POS-Setup-0.1.0-x64.exe`. pnpm forwards a literal `--` to the script, so electron-builder ignored `-c.extraMetadata.version`.
- Fixed: CI now runs `npm pkg set version=0.1.<run>` in `apps/desktop` before building (CI only, never committed). The installer name, Windows file version and `app.getVersion()` then all carry the build number.
- To verify on the next Windows CI run: the installer is named `PharmaPro-POS-Setup-0.1.<run>-x64.exe`.
