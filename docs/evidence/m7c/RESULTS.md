# M7C preparation evidence

Date: 2026-11-06. Branch `claude/pensive-maxwell-kq62v1`; candidate is the commit containing this evidence, application source baseline `5aa0d082919411995b193b3d0c7b1523ab86a671`. `git diff HEAD --name-only -- apps packages database` was empty. No product, migration, production licensing or update-trust source changed. [Preparation source hashes](SOURCE_SHA256.json); [commands and exit codes](commands.json). Full historical M7A results remain in their original evidence folders.

## Actual current executions

Windows 11 x64, Node 24.19.0, pnpm 10.28.0; Python 3.12.10; cfn-lint 1.60.0 installed only into the local external build cache. API/release/HTTP-bridge tests used the disposable localhost PostgreSQL 16.15 Docker fixture, never the existing Lightsail/MariaDB deployment or real pharmacy data. SQLite/TLS tests use actual local databases and localhost TLS; publisher/installer adapters remain injected.

| Selection                                                                 | Passed | Failed | Skipped | Evidence                             |
| ------------------------------------------------------------------------- | -----: | -----: | ------: | ------------------------------------ |
| Update freshness, service, branch barrier and TLS engine (4 files)        |     50 |      0 |       0 | [updates/LAN](updates-lan.log)       |
| Owner purpose-bound consent and production/default-deny support (2 files) |     11 |      0 |       0 | [support](support.log)               |
| Vendor release sequencing/storage controls (1 file)                       |      7 |      0 |       0 | [releases](releases.log)             |
| Root architectural boundaries and real HTTP bridge (3 files)              |     17 |      0 |       0 | [architecture](architecture.log)     |
| New local preparation/renderer/cost safety tests (Python)                 |      9 |      0 |       0 | [preparation](preparation-tests.log) |
| **Non-overlapping selected total**                                        | **94** |  **0** |   **0** | Does not include old M7A totals      |

CloudFormation `cfn-lint --template deploy/staging/lightsail.cfn.json --regions ap-south-1`: **exit 0, no diagnostics**. This uses local resource schemas, not AWS account validation or stack/change-set creation. [Output](cfn-lint.log), [tool version](tools.log). Renderer test creates a local temporary draft directory and verifies that a second run cannot overwrite it; no network/deploy operation exists in the renderer. The tests enforce staging-only fields, narrow CIDRs, configuration injection refusal, service/DB separation, secure auth/default-off support and correct full-installer cost arithmetic. [Computed cost rows](artifact-costs.json).

Changed Markdown/JSON [format checking](changed-format-check.log) and [local file-link checking](local-links.log) passed; the final commit whitespace check uses git diff --cached --check. Python is standard-library-only; no dependency lockfile or existing runtime was changed. One initial attempt to invoke cfn-lint with `python -m cfnlint` failed because that package lacks the module entry point; the installed CLI entry point was then used successfully. This was a tool invocation correction, not a passing cloud deployment test.

## Read-only remote evidence

Owner explicitly authorized checking the screenshot-identified existing server using the region-matching SSH key in Downloads. Only OS/resource/process/service/port/firewall metadata was read. The [sanitized inventory](lightsail-inventory-sanitized.json) records the observed capacities and private-transcript hashes. No key contents, host address, business names, firewall addresses, environment values, website files or DB data are committed. All six checked application services were active in the follow-up. No service restart/reload, package install, config edit or benchmark occurred on the remote server. Docker-not-found and stderr formatting for `nginx -v` were observations, not modifications or failures of the running websites.

Capacity is **not approved**: 2,657 MiB available at the initial snapshot minus the proposed 1,920 MiB staging budget leaves 737 MiB, below the proposed 1 GiB existing-workload reserve. This is a short snapshot, not observed peak capacity. No account bill, CPU-credit history, AWS firewall or website response-time evidence was collected.

## Not run / still open

The six historical M7A follow-up skips were **not rerun**: four restricted-role cases, one pg_dump restore, one opt-in benchmark. [Exact definitions and closure prerequisites](../../M7C_SECURITY_CLOSURE.md). They have not become passes because the selected suites above have no skips. Full desktop/browser/package regressions were not repeated for this preparation; application source did not change. Prior builds/typecheck/lint remain dated historical evidence, not newly claimed current runs.

Not run: actual Nginx assembled-config syntax test with target certificates, Linux systemd/PG installation/runtime validation, cloud provisioning, DNS/CA renewal, real bucket retention/overwrite/restore, hosted TLS, monitoring alert delivery, load/peak baselines, off-site decryption/PITR/DR/rollback or enabled multi-process signed-update lifecycle. The native service/PG drafts intentionally require reviewed identities, secrets, dependency bundles and backup configuration. Static tests are not operational acceptance.

Physical scanner/printer, installer/AuthentiCode, USB/DPAPI, two physical PCs, power loss and old-PC acceptance remain intentionally deferred to final testing. Owner-reported November 5 basic scanner/receipt success remains EVID-OWNER-001/002; no new physical pass or regulatory compliance claim is made.

No AWS/bucket/DNS/billing resources were created, no certificates/services purchased, no production enforcement or updates enabled. Production remains prohibited. Review the [architecture](../../M7C_STAGING_PLAN.md), [costs](../../M7C_COST_AND_SIGNING.md) and [approval packet](../../M7C_DEPLOYMENT_APPROVAL.md) before authorizing any deployment.
