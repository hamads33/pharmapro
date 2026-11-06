# M7C private alongside deployment — actual validation

**Current backup decision:** Owner selected Cloudflare R2 for backups on 2026-11-06; no Cloudflare account exists yet. Account/bucket creation, custody, retention and off-site restore verification remain pending. Update-artifact hosting is not approved by this backup choice. See [R2 setup](M7C_R2_BACKUP_SETUP.md).

Deployment date: **2026-11-06**. Owner explicitly authorized deployment on the existing server, then chose **private deployment, measurement and guidance** while a domain is undecided. This supersedes the earlier preparation-only deployment prohibition **for this private staging scope only**. No new VM, paid service, public DNS, public certificate, production enforcement, production updates or pharmacy pilot is authorized or created.

**Result: private staging is running alongside the existing apps.** It is IMPLEMENTED AND TESTED for the startup, isolation, permission and browser checks recorded here. It is not a fully accepted trusted/public staging environment or PRODUCTION APPROVED. No actual pharmacy data was paired or uploaded. Owner-reported scanner/printer success and deferred final physical acceptance are unchanged.

## What is deployed

Application base commit `14f462fc8fd6defc5141ba62777d316d2a98d222`, plus the Zod security dependency patch included in this deployment commit. Active release label `14f462f-zod467`; final archive SHA-256 `f76c5e862615d0cb3b95a61eb36d236adba2c4ae772b278ea4f0d7a1ef7e6beb`. The archive contains compiled web/API builds, pinned runtime dependencies and unchanged migration/grant files. See [artifact manifest and execution evidence](evidence/m7c-private/RESULTS.md).

| Component           | Actual isolation                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL 16.15    | Extracted Ubuntu packages under the PharmaPro root; no apt/dpkg installation hooks or default cluster. New cluster/data directory on loopback 55432. JIT off; existing OS libraries unchanged. |
| Cloud API           | Dedicated user/unit and DB roles; loopback 14400, pharmacy schema 8                                                                                                                            |
| Vendor API          | Separate user/unit and DB roles; loopback 14100, vendor schema 4; staging-only licence key, no release-signing key                                                                             |
| Private HTTPS proxy | Separate unprivileged Nginx process/unit/configuration/PID/temp directories; loopback 19443/19444; existing nginx.service and its port 80/443 sites untouched                                  |
| Files and secrets   | New /opt, /etc, /var/lib and /var/backups PharmaPro-scoped paths; root-only credentials/env; narrowly grouped staging TLS/issuer keys                                                          |
| Runtime             | Existing compatible Node 22.23.3 binary used read-only; Linux pure-JS dependencies built off-host, lifecycle scripts disabled, frozen separate runtime lock                                    |
| Resource limits     | PG 512 MiB/50% of one CPU; APIs 384 MiB/25% each; private proxy 64 MiB/10%; lower priority. These are ceilings, not allocated RAM.                                                             |

Only four new PharmaPro services were enabled. Systemd configuration was reloaded to register them; existing applications were not restarted/reloaded. Package binaries were extracted rather than globally installed. No Docker daemon, global Node change, MariaDB change, existing Nginx edit, shared certificate change, firewall opening or AWS resource operation was performed. Root-only Nginx/configuration and service-state baselines were recorded before changes.

## Measurements and hosting guidance

Final short idle/health-check sample at approximately 16:32 UTC:

| Metric                                     |                                                                  Actual observation |
| ------------------------------------------ | ----------------------------------------------------------------------------------: |
| Combined staging cgroup MemoryCurrent      |                              **~138 MiB** (PG ~79, cloud ~28, vendor ~28, proxy ~2) |
| Staging directory disk use                 | **~187 MiB**, including extracted packages and retained old/new release directories |
| Remaining system RAM available             |                                                                       **~2.51 GiB** |
| Remaining root disk                        |                                                            **~57.79 GiB**; 25% used |
| Combined staging CPU, one-core equivalent  |                                                   **~0.055%** over ~10 seconds idle |
| Whole-host CPU busy                        |                                                **~0.6%** over the same short sample |
| Automatic service restarts in final sample |                                                    **0** for all four staging units |

Upload archives in /tmp and minor systemd/journal metadata are outside the directory subtotal; root free-disk measurement includes them. MemoryCurrent includes cgroup-accounted memory/cache and is not a forecast of peak transactional usage. An earlier snapshot measured ~134 MiB; normal cache/activity variation is expected. The original **1.9 GiB was a conservative planning envelope, not measured consumption or a reserved allocation**.

**Guidance: keep this server for current private/light staging; these measurements do not indicate an upgrade is needed now.** Maintain the limits, avoid on-host builds, and measure again with representative catalogue, sync, auth and reporting activity before increasing load or approving a pilot. This is not a concurrency, 24–72-hour peak, CPU-credit or 10,000-device capacity certification. Shared root/kernel/disk failure-domain risks remain, even though the existing apps are unaffected by this installation.

## Existing deployment protection — observed

- Six protected existing service MainPID/start-state snapshots remained identical and active, including the current web/database/application workers.
- All existing /etc/nginx file hashes matched the pre-deployment snapshot. No existing Nginx reload/restart was issued.
- One sequential homepage GET per configured hostname checked **15 existing virtual hosts**: nine HTTP 200, five 301 and one 302; no curl failures. Bodies and business names were not retained in public evidence. Local TLS verification was bypassed for routing diagnostics only, so this does not certify their public certificate chains.
- All five new listeners are 127.0.0.1 only. Existing public 80/443 and SSH/firewall configuration were left alone.

These are concrete checks, not a guarantee against every future outage. The snapshot/PID check does not establish a multi-day performance baseline or inspect existing business data.

## Browser, database and security checks

Owner and vendor pages return HTTP 200 and show their Sign in forms in an isolated Chrome context, with **zero page errors**. Both health endpoints report healthy DB connections; cloud reports schema 8 and no enrolled checkout device. Both unauthenticated session endpoints return 401. Each runtime can select from its own DB and is denied cross-DB connection, schema creation, migration-ledger edits and audit/security-metadata mutations. Probes wrap any attempted write in a transaction/rollback. Operational support returns **503 disabled**; production-mode server auth retains mandatory MFA and Secure cookies.

Synthetic `owner@pharmapro.invalid` and `admin@pharmapro.invalid` first-use accounts were created. No default password or authenticator factor was chosen for the owner. One-time setup links were delivered to a protected **local file outside Git**, not email or public logs. The owner must choose passwords and enroll MFA. Full remote MFA/paired-desktop business workflows are not claimed by the sign-in-page smoke test.

### Dependency finding discovered during deployment

The initial selected runtime audit found Zod 4.1.13 affected by the high-severity collection-validation memory-exhaustion advisory [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), patched upstream from 4.6.6. **DEPLOY-SEC-01 is resolved for the deployed runtime** by pinning Zod **4.6.7** in API, vendor server, contracts/licensing packages and both dependency locks. No pharmacy feature/business-logic source or database migration was altered.

After regression tests, a hash-verified bundle replaced only the private staging symlink and its three API/proxy units; the PG/data and existing applications stayed running. The final runtime dependency audit reports **0 known advisories** for that selected production dependency tree at the check date. This is not an audit of every desktop/dev dependency or a guarantee of no unknown vulnerability. The initial private-only bundle was replaced before handoff; its immutable directory is retained for traceability, not an invitation to roll back to vulnerable validation code.

## Validation results and limitations

Current patched-source runs: **618 unit/integration tests passed, 0 failed, 12 skipped**; workspace/root typecheck and lint passed (four existing review-test console warnings); all four deployed app builds passed. Live private browser smoke checks passed for both pages. These are current runs, separate from historical M7A/M7C totals.

The twelve skips are four restricted-runtime role tests, one pg_dump restore, one opt-in owner benchmark, five opt-in desktop performance/import analyses and one POSIX file-mode test skipped on Windows. Deployed-role denial probes provide additional evidence but **do not turn the historical named role tests into passes**. Full browser fixture/Electron suites were not rerun for this deployment; live sign-in-page checks and the complete service/unit suite are the reported scope.

One-time local AES-256-GCM logical backups were created for both new DBs; decryption and pg_restore archive-list inventory passed. **No recurring schedule, off-site copy, off-host encryption-key custody, full restore-to-DB, WAL/PITR, DR or rollback rehearsal is claimed.** The initial-backup helper has an explicit small-dump ceiling and is not production backup automation. Public domain/CA HTTPS, external alerting, longer capacity tests and enabled main/counter signed-update lifecycle remain open. The original STAGE-01–13 procedures remain the acceptance checklist; do not mark all gates passed from this private rollout.

General licensing remains advisory. Production trusted licence/update keys remain empty, packaged development update trust remains blocked, no release key/feed was activated, and operational support remains hard-disabled. Hardware/installer/USB/DPAPI/two-PC/power/performance acceptance stays at the final testing stage, with the positive owner smoke reports preserved.

## Private access and next steps

An SSH tunnel on the owner's current computer forwards localhost 19443/19444. Use `https://localhost:19443` for Owner and `https://localhost:19444` for Vendor. The private certificate is self-signed for localhost only; public trusted HTTPS is pending a domain. No OS root certificate was installed, no global TLS check disabled and no existing-site certificate altered. If the tunnel closes, use the parameterized [Windows tunnel helper](../deploy/staging/private/Open-PrivateStaging.ps1) with the authorized server/key; host-key checking stays enabled.

Next: complete private password/MFA onboarding; observe realistic staging load; choose a public staging domain only when ready; approve off-site backup custody/retention and monitoring recipients before trusted/public acceptance. No purchase, public publication, pilot, production enforcement/update enablement, M7D or M8 expansion follows automatically. Review this deployed private stage first.
