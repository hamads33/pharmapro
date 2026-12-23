# Migration log

Local Windows session, 23 December 2026. All data generated locally.

* 01:02 — Clean branch created. Found mobile in the owner-app branch only. Started locked pnpm install. Separate detached legacy checkout used for builds.
* 01:06 — Fastify routes, DB ledger, device enrollment, owner session and vendor boundaries mapped. Started four workstreams for sync, reports, licensing and cloud integration.
* 01:12 — Fixed startup failure in the account template. First limited three-instance run started. Auth integration caught a malformed uppercase address in the test fixture.
* 01:17 — Tested the mobile API source unchanged. Referrer policy caused Chromium to submit a null Origin. Changed the cloud HTML policy to same-origin and repeated browser navigation checks.
* 01:19 — Rejected initial comparison based on wrong-length synthetic cookies. Enforced 43-character owner cookies and regenerated the fixture. First matched run showed slower p95 on Go. Reduced owner identity lookup to one round trip and removed unnecessary password and MFA data from report authentication.
* 01:22 — Expanded run included TLS proxy and the licensing health check. Verified backup replay against source prefix.
* 01:26 — Reproduced the retention test with its SQLite journal clock aligned with the simulated desktop clock. No desktop source edit. All three targeted cases passed.

* 01:45 — Started 86400-second run on the pre-support-forms build after a 200 ms queue wait produced two recovery errors in the bounded run.
* 01:56 — Fresh PostgreSQL 16 integration passed 23 tests plus four role cases. Per-database owners migrated, all 36 cross-database attempts were rejected and four backup-role dumps could be listed.
* 01:58 — Verified git diff against the original apps and packages trees is empty. Release artifacts remain unidentified.
* 24 Dec 01:19 — Aligned clocks only in disposable harnesses. Desktop and Electron failures cleared on retest. Verified separate volume restore, mobile HTTP and vendor browser flows.
* 24 Dec 02:06 — Both 86400-second trials passed artifact checks. Production deployment remains on hold.
