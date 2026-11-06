# Private alongside deployment

Owner authorized deploying on the existing server, then explicitly chose **private access and measured resource use**. Current result and remaining gates: [M7C staging validation](../../../docs/M7C_STAGING_VALIDATION.md). This is not customer/production release authorization.

The deployed topology has four new systemd units only: `pharmapro-staging-postgres`, `pharmapro-staging-cloud`, `pharmapro-staging-vendor`, and `pharmapro-staging-proxy`. All five new ports bind IPv4 loopback. The proxy runs as a separate unprivileged Nginx instance, with its own configuration, PID, temporary directories and ports; the existing `nginx.service`, port 80/443 sites and certificates are untouched.

| Private endpoint          | Purpose                                |
| ------------------------- | -------------------------------------- |
| `https://localhost:19443` | Owner web and `/owner/` API proxy      |
| `https://localhost:19444` | Vendor portal and `/vendor/` API proxy |
| `127.0.0.1:14400`         | Cloud API, not public                  |
| `127.0.0.1:14100`         | Vendor API, not public                 |
| `127.0.0.1:55432`         | Dedicated PostgreSQL 16.15, not public |

Open the two HTTPS endpoints through an authorized SSH local forward. The Windows helper requires an explicit server and local key path; it starts a hidden tunnel, checks the existing SSH host key, and refuses port-forward failure. It does not install a certificate, open a firewall, change DNS or start a service on the server. The private TLS certificate is self-signed for localhost/127.0.0.1 only; it is not commercial publisher/CA trust. An isolated browser validation context accepts it only for this staging check; no OS trust or production TLS checking is disabled. HSTS is hidden at the private proxy so testing localhost does not impose a localhost-wide policy on unrelated local apps.

First-use links for synthetic `owner@pharmapro.invalid` and `admin@pharmapro.invalid` were issued privately, with no email sent. No default password exists; the operator chooses a password and enrolls mandatory MFA. Tokens are single-use and expire after 30 minutes. Neither links nor credentials belong in Git. If needed, the authorized operator can run the existing owner-reset/vendor reset-password CLI against **only the staging environment**, capturing output privately; do not reset another account or bypass MFA.

## Recorded installation approach

1. Record source commit, available ports/resources, protected-service PID/start state and Nginx configuration hashes; make a root-only configuration backup.
2. Extract approved Ubuntu 16.15 PostgreSQL/client/libpq packages under `/opt/pharmapro-staging/runtime/postgres`; do not run apt install, dpkg installation hooks, package upgrades or default-cluster creation. The actual first run captured six protected application services; the reusable first-run helper can snapshot all currently running units. PostgreSQL JIT is off, avoiding a new LLVM dependency. Existing Node 22.23.3 is used without modifying it.
3. Build APIs/websites off-server. Build a Linux pure-JS runtime dependency tree with lifecycle scripts disabled using the committed runtime package/lock manifests. Direct runtime versions match source, including patched Zod 4.6.7. Copy those manifests to package.json/package-lock.json in an isolated build directory before `npm ci --omit=dev --ignore-scripts`; do not install dependencies on the live server. Frontend build origins are the two localhost HTTPS endpoints above.
4. Hash and upload a release archive containing only compiled apps/static files, runtime dependencies and migration/role files. Bootstrap scripts verify the hash, refuse pre-existing data/environment files and use separate users/roles. Apply migrations only in the two new PostgreSQL databases, then runtime grants. No existing MariaDB database is accessed.
5. Start only the four new named units, then verify healthy APIs, browser sign-in forms, cross-DB/DDL/audit denials, support hard-disable, loopback binds, unchanged protected-service PID/start state and existing Nginx hashes. Current replacement script switches only the staging symlink and three staging app/proxy units, with a health-failure rollback; it does not reset data or restart PostgreSQL/other apps.

These are **first-run or specifically scoped maintenance scripts**, not an unattended generic deploy system. Do not rerun setup on an initialized server. Runtime extraction is not registered with the host package manager: track PostgreSQL security releases and patch this private runtime deliberately after staging validation. Do not use a global package upgrade as its maintenance mechanism.

`initial_backup.mjs` creates one-time root-only AES-256-GCM logical backup files and validates decryption/archive inventory, with a 16 MiB initial-dump ceiling. It is not recurring/off-site/PITR protection; encryption-key custody remains local until explicitly transferred under the recovery plan. No real pharmacy data should be introduced before those gates are resolved. No monitoring alerts, paid storage, public DNS or public certificate were configured by this deployment.

Shutdown/rollback is scoped to the exact `pharmapro-staging-*` units and paths. Never stop/restart the existing Nginx, MariaDB, PHP, Redis, Node website or email worker. Do not remove database directories, delete credentials or execute a recursive cleanup as a rollback. Preserve old immutable release directories and use a reviewed symlink rollback if necessary; production/update trust stays disabled.
