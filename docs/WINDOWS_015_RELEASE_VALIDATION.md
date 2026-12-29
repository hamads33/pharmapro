# Windows 0.1.5 release validation

The December 29 UTC run started from a clean `migration/go-htmx` checkout matching GitHub at `17c6b88`. The tested package was built from `03739aa`. The live Go licensing deployment was already running.

| Gate | Result | Evidence |
| --- | --- | --- |
| Candidate identity | Pass | NSIS candidate matched the recorded SHA-256 `96ADAE91C0D2F35EEDC45D642057A06153420DA75939D440845B6AD3299E3F94`. Archived extracted and tested app archives matched. Installer identity tests passed 3/3. |
| Required activation | Pass | No-credential packaged smoke passed 1/1. An isolated fresh profile required activation before setup and ignored development overrides. |
| Live packaged refresh and suspension | Pass | Live smoke passed 1/1 in 13.7 seconds. A disposable single-device licence activated, opened synthetic checkout at schema v20, refreshed while active, and displayed the suspension warning after a second online refresh. The backup control remained enabled. |
| Server confirmation and retirement | Pass | One activation and two refresh issuances for one installation advanced the entitlement sequence to 3. The QA licence ended suspended and the synthetic customer archived. |
| Public licensing and portal boundary | Pass | TLS validated against the public IP. Malformed POST bodies received 400 on each licensing route. Owner and staff routes returned 404 on the public IP and 200 on their respective private listeners with the expected host headers. The four PharmaPro services, Nginx and the certificate timer were active. |
| Clean NSIS installation | Blocked | No disposable Windows guest was available. Windows Sandbox and full Hyper-V were disabled. Follow the [clean-install procedure](WINDOWS_CLEAN_INSTALL_ACCEPTANCE.md) in a fresh guest. |
| Windows publisher signing | Blocked | Authenticode reported `NotSigned`. |

The Windows smoke copied the package to a temporary isolated profile and loaded the unmodified application archive. The live QA licence was issued and suspended through an audited SSH fixture scoped to a generated synthetic customer and licence in the licensing database. This covered the POS-to-licensing API path. Authenticated staff issuance and onboarding remain separate checks. An initial runner launch used an incorrect Playwright path and ended before activation. Its unused fixture was suspended and archived, and a new fixture was used for the passing run.

The run verified access to the backup control after suspension. Actual backup and restore, installer wizard and shortcut behavior, in-place upgrade and data retention, and printer and scanner operation still require their own evidence. Native Android, signed OTA, off-site restore, and three-instance 512 MiB/one-vCPU capacity and endurance remain open as tracked in the [handover](CURRENT_HANDOVER.md).
