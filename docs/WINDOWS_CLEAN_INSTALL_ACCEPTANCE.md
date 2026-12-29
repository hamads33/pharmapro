# Clean Windows installation acceptance

Use this procedure for the exact 0.1.5 NSIS candidate in the workstation handover. See [installer identity](WINDOWS_INSTALLER_IDENTITY.md) and the [licensing runbook](PRODUCTION_IP_LICENSING.md) for the associated release controls.

## Prepare the guest

- Start a clean disposable Windows x64 VM or a fresh Windows Sandbox session. Use a standard local account for the install. Keep the guest's profile, desktop and application data separate from the host. Supply the candidate by attaching a read-only source or copying only the candidate and independently recorded checksum into the guest. Keep host POS folders, backups, shared clipboard credentials and client data outside the guest.
- Before launching setup, confirm that Installed apps has no PharmaPro POS entry, there is no profile at `%APPDATA%\PharmaPro POS`, no installation directory at `%LOCALAPPDATA%\Programs\PharmaPro POS`, and no PharmaPro POS shortcut on the desktop or Start menu. If a check finds existing state, move to a fresh guest or revert the guest snapshot before continuing.
- Verify the candidate hash and publisher status inside the guest. The expected SHA-256 for this exact 0.1.5 candidate is `96ADAE91C0D2F35EEDC45D642057A06153420DA75939D440845B6AD3299E3F94`. Its expected Authenticode status for the controlled pilot is `NotSigned`. Record the Windows build and installer hash. Keep Windows security settings in place. If local policy blocks the unsigned pilot candidate, record the block and use an approved signed candidate for the next attempt.

```powershell
$candidate = Get-Item -LiteralPath '.\PharmaPro-POS-Setup-0.1.5-x64.exe'
Get-FileHash -LiteralPath $candidate.FullName -Algorithm SHA256
Get-AuthenticodeSignature -LiteralPath $candidate.FullName |
    Select-Object Status
```

## Check installation and first launch

1. Run the NSIS wizard interactively under the standard account with the default destination. Record the prompts and exit result. Confirm that no administrator elevation was required.
2. Check Installed apps for one PharmaPro POS entry at version 0.1.5. Confirm the production uninstall key under `HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\5eb4de3b-9a3c-5a8d-9166-d66654701095`. Check that the desktop has exactly one PharmaPro POS shortcut and that the Start menu also has one entry. Both should launch the installed executable in the current user's installation directory.
3. Launch from the desktop shortcut. Check that activation is required before administrator setup and that first launch creates the profile at `%APPDATA%\PharmaPro POS`. Close and reopen from the Start menu as a separate shortcut check.
4. For the connected pilot in the same isolated guest, obtain a short-lived, single-device QA licence through the private SSH staff workflow. Activate, create a synthetic administrator, complete setup and make a synthetic checkout. Restart the installed app and check that activation, login and the sale persist. Verify online refresh while active, suspend the same QA licence through the private staff workflow and refresh again. Check that the app reports suspension and that allowed records, reports, returns and backup controls stay accessible. Retire the QA licence after the run. Keep all licence values, passwords, setup links and tokens out of logs, captures and shared material.
5. Save the results for the exact candidate as pass, fail or blocked per step. Record any installer, shortcut, profile, activation or persistence failure. The archived packaged smoke check uses an isolated runtime copy. Use the NSIS wizard and installed executable for evidence on the installation gate.

## Keep other Windows gates separate

Use disposable snapshots and synthetic populated data for in-place upgrade, same-version reinstall and uninstall/reinstall retention checks. Capture a verified backup before these checks, then compare the licence state, users, sale totals and stock across restarts. Validate backup recovery, thermal printing and barcode scanning on the intended physical hardware. The clean guest run and the physical pilot each have their own results. The unsigned candidate is for the controlled pilot only.
