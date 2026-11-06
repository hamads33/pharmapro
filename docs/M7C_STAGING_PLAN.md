# M7C trusted staging preparation

**Current private deployment (2026-11-06):** owner subsequently authorized alongside deployment and explicitly chose private access and measurement. It is now running, with [actual validation and guidance](M7C_STAGING_VALIDATION.md): ~138 MiB service memory, ~187 MiB staging directories, ~2.51 GiB RAM and ~57.79 GiB disk remaining in the short sample. Existing protected services/configurations stayed unchanged. Earlier preparation prohibitions/budgets below are historical context, not a current ban on this authorized private scope. No public/production release, paid provider or real pharmacy data is approved.

Prepared 2026-11-06 from `5aa0d08`, branch `claude/pensive-maxwell-kq62v1`. **Preparation only: no infrastructure purchased, provisioned or deployed.** Owner provisionally accepted M7A and authorized this planning milestone plus read-only inspection of the existing Lightsail host. Actual deployment is BLOCKED BY OWNER DECISION. No component is PRODUCTION APPROVED.

Companion documents: [M7A closure and six skips](M7C_SECURITY_CLOSURE.md), [cost/storage/signing comparison](M7C_COST_AND_SIGNING.md), [operations/DR/update runbook](M7C_OPERATIONS.md), [approval and validation checklist](M7C_DEPLOYMENT_APPROVAL.md), [IaC drafts](../deploy/staging/README.md), [current preparation evidence](evidence/m7c/RESULTS.md).

## Existing Lightsail host: can staging run alongside the current sites?

**Conditionally possible for a small synthetic staging workload; not cleared for deployment.** The owner prefers an alongside option. The read-only SSH inventory confirms a compatible OS and spare capacity at one moment, but not enough evidence to promise noninterference. A separate staging VM is the safer recommendation; the existing host remains a cost-saving candidate only after capacity and change review.

Sanitized observation on November 6 (short sample, not a load test):

| Item            | Observed fact / limitation                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Region          | Screenshot identifies Mumbai, ap-south-1. AWS billing/account inventory not accessed.                                                                                     |
| OS / CPU        | Ubuntu 24.04.4 LTS, Linux 6.17 AWS kernel; 2 logical CPUs                                                                                                                 |
| RAM             | 3,834 MiB total; 1,176 MiB used; 2,657 MiB available at initial sample                                                                                                    |
| Swap            | 2,047 MiB configured; essentially unused; not counted as safe memory headroom                                                                                             |
| Root disk       | 76.45 GiB total, 18.46 GiB used, 57.98 GiB available, 25% used                                                                                                            |
| Load            | 0.00/0.00/0.00 at initial snapshot; short vmstat sample includes transient CPU/I/O activity, not a peak profile                                                           |
| Existing stack  | Nginx 1.24, MariaDB 10.11, PHP 8.3 FPM, Redis, Node website and transactional email worker; existing Node binary v22.23.3                                                 |
| Ports           | Existing web 80/443, SSH 22; local 3306/6379/3001. Proposed 14400/14100/55432 were not listed as listeners. Recheck immediately before any future change.                 |
| Host state      | UFW active; six checked application services active at follow-up. Docker executable absent. No PostgreSQL listener observed.                                              |
| What is unknown | Exact purchased bundle/current bill, CPU credits/peaks, traffic, DB growth, scheduled jobs, backup load/retention, AWS-side firewall, current alerts and restore evidence |

Only OS/resource/process/service/port/firewall metadata was read. No website files, databases, credentials or application environment values were inspected. SSH key contents, public host address, firewall source addresses and business service names are not committed. Private raw inventory stays outside Git. No package installation, configuration edit, service restart/reload or benchmark was performed on that host. SSH authentication logs and ordinary read side effects are expected; application behavior was not deliberately exercised.

Proposed conservative staging memory envelope: cloud API 384 MiB, vendor API 384, dedicated PostgreSQL cluster 768, backup worker 256, monitoring 64 and incremental proxy allowance 64 = **1,920 MiB**. This is a budget, not measured application usage. 2,657 − 1,920 = **737 MiB** left at the observed snapshot, below a proposed 1 GiB reserve for existing workloads. Therefore the standard envelope is **not approved on the current host**. Cgroup ceilings limit damage but cannot isolate shared disk, kernel, Nginx reloads or root compromise.

Before considering co-hosting: collect at least a representative 24–72-hour CPU/RAM/disk-I/O/credit/backup-job baseline through existing read-only metrics; determine business peak and scheduled tasks; agree an existing-site latency/error budget and a staged load-test window. Do not run stress tests on the live host during this preparation. Require reserve ≥1 GiB under agreed peak load, no swapping/OOM, disk ≥30% free after forecast retention, no unacceptable existing-site p95/error regression and safe CPU credit balance. Thresholds are proposals for owner/operator approval. If they cannot be met, use a separate VM rather than silently shrinking reliability margins or upgrading/stopping the current server.

## Deployment options

| Option                                                           | Isolation / tradeoff                                                                                                                         | Preparation recommendation                                                                                                                                                                                               |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A: current Lightsail, native services alongside websites/MariaDB | Separate users, paths, ports, PostgreSQL cluster, DB roles, Nginx vhosts and quotas; shared root/kernel/disk/proxy and failure domain remain | Cheapest incremental compute if unchanged, but capacity unverified and standard budget fails current reserve proposal. Do not install Docker, replace Node/Nginx, change existing MariaDB settings or alter other sites. |
| B: separate 4 GiB Linux Lightsail staging VM                     | No added service/DB/proxy load on the current business host; single staging failure domain                                                   | Lean, synthetic staging candidate; benchmark before selecting. Build off-host. Not a claim of 1,000/10,000 customer capacity.                                                                                            |
| C: separate 8 GiB Linux Lightsail staging VM                     | Better memory headroom; current websites remain untouched                                                                                    | Preferred safety baseline if owner approves recurring cost. Still requires measured capacity, backups and patch/recovery ownership.                                                                                      |

No option is provisioned or selected on the owner's behalf. The optional CloudFormation template creates a **new** staging VM only; it never imports or modifies the current server. Co-hosting instead uses reviewable native-service drafts, installed manually only after approval. Cost figures and provider qualifications are in the cost document.

## Logical architecture

```mermaid
flowchart LR
  T[Approved synthetic-data testers] -->|HTTPS / allowlist| N[Staging-only Nginx vhosts]
  N --> O[Owner web: static build]
  N --> V[Vendor portal: static build]
  N --> A[Cloud API: loopback 14400]
  N --> L[Vendor API: loopback 14100]
  A --> P[(Cloud DB: one installation)]
  L --> Q[(Vendor DB: separate roles)]
  P --> B[Encrypted off-site backup + WAL]
  Q --> B
  R[Approved release manager] --> S[Immutable software artifact bucket]
  L --> M[Signed short-lived metadata]
  D[Isolated nonpackaged dev desktop] --> M
  D --> S
```

All boxes are proposed topology, not deployed resources. Existing websites/MariaDB are outside the new paths, users, database cluster and virtual hosts. For co-hosting they necessarily share the existing Nginx process; adding those vhosts requires a future approved `nginx -t` and graceful reload with rollback ready. Do not replace the entire Nginx configuration, change default vhosts or bind a second service to their 80/443 listeners.

## Host and deployment isolation

- Dedicated roots: `/opt/pharmapro-staging/releases/<commit>`, `current` symlink, isolated Node runtime, `/etc/pharmapro-staging`, staging-only logs/backups/PG data. Root owns immutable code; apps cannot rewrite releases, environment or each other's files.
- Distinct unprivileged `pharma-stage-cloud` and `pharma-stage-vendor` users; no sudo/Docker/root groups. Root-managed environment files mode 0600; vendor staging key readable only by its service through a narrowly permissioned key file/directory. Cloud user cannot read vendor keys. Separate backup/monitor roles.
- Use the frozen lockfile, recorded source commit, SBOM/dependency scan and artifact hashes. Build both static sites in isolated CI with their **correct existing** variables: VITE_API_BASE_URL and VITE_LICENSE_API_URL. Test the packaged server dependency closure and retain SQL migration directories; no npm/pnpm install or native build on the existing live server.
- Review any future package-manager transaction and service auto-start/restart hooks before installing PostgreSQL or backup tools on a shared host. Do not run a blanket upgrade or let installation create/start an unreviewed default cluster; package-level side effects are another reason a separate VM is safer. No package install script is supplied or executed here.
- Keep the existing Node 22 binary and application units unchanged. A separate staging runtime avoids global package changes. Pin the approved Linux runtime/build tools and verify distribution checksums. File drafts alone do not install the runtime or dependencies.
- API/vendor loopback binds 14400/14100; PostgreSQL dedicated port 55432. Restrict SSH to approved operator addresses and staging HTTPS to approved testers. Check both AWS firewall and host IPv4/IPv6 rules; no public database/exporter/admin-listener ports. Do not broaden existing SSH/web firewall rules to accommodate staging.
- Apply API/vendor memory/CPU/task ceilings; PG limit only to the **named staging cluster**, backup/monitor quotas and disk/log retention. Quotas and proposed existing-workload reserve require measured validation before co-hosting.

## HTTPS and authentication

Proposed names: owner, api, vendor and license under a single approved staging base domain belonging to the company. Related owner/API origins must remain same-site for SameSite=Strict cookies. The example uses reserved `example.invalid`; it cannot be a real endpoint. DNS ownership/approval is pending.

Use separately issued staging-host HTTPS certificates and automated renewal. Prefer DNS-01 with a token limited to the staging zone to avoid editing existing port-80 sites; first test renewal against the CA's test service. Do not modify current certificates or install a root certificate on customer PCs. End-to-end HTTPS, secure cookies, exact CORS origins, CSP, anti-frame/no-sniff/referrer controls, sanitized X-Forwarded-For and rate limits are acceptance requirements. Nginx draft HSTS is short and has no includeSubDomains; existing application responses have their own stronger HSTS, so isolate the staging subdomain tree and verify resulting headers before choosing a real domain. Do not apply a parent-domain HSTS policy to the owner's existing sites.

Let's Encrypt is a no-certificate-fee HTTPS option; DNS-01 avoids an inbound port-80 validation dependency. DNS hosting, operational effort and any selected commercial CA remain separate costs. [Ubuntu's HTTPS/ACME guidance](https://ubuntu.com/server/docs/how-to/security/obtain-tls-certificates/).

Both server drafts use NODE_ENV=production **for secure server behavior in an isolated staging environment**, with required MFA, distinct session/MFA secrets and Secure cookies. This is not a production rollout. General desktop licensing stays advisory; operational support is hard-disabled there; production keys/update mode stay empty/disabled. Do not set insecure cookies or weaken MFA to make a staging demo work.

Staging access allowlists are additional protection, not substitutes for authentication. No trusted forward headers from arbitrary peers; only the loopback reverse proxy reaches API ports. External public health checks must not expose detailed DB/sync state; probes should use approved test addresses or local dependency probes.

## PostgreSQL and tenant boundaries

Use a new PostgreSQL 16 cluster on loopback 55432 with a dedicated data directory/unit, independent of the current MariaDB and any other cluster. Keep PG patch version compatible with tested 16.15 or a subsequently validated security patch; no unattended major upgrade. DBs: `pharma_stage_cloud` and `pharma_stage_vendor`. Add a separate cloud DB/service identity **per additional pharmacy installation**; the present schema does not provide shared-database multitenancy or branch consolidation.

Separate migration-owner roles and non-owner NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOINHERIT runtime LOGIN roles. Revoke PUBLIC database CONNECT and schema CREATE; grant each runtime access only to its own DB. No role memberships bridging cloud and vendor, dblink/FDW or shared credentials. Apply migrations as migration owner, then the corresponding `database/postgres/roles.sql` / `database/license/roles.sql`; runtime must not own schemas/tables or disable triggers. Reapply/review privileges after each additive migration.

SCRAM authentication, explicit per-DB/role pg_hba entries, bounded pools/connections and non-public network access are required. Local loopback connections do not claim encrypted DB transport: if DB moves off-host, require private networking plus TLS verify-full/CA validation, not rejectUnauthorized=false. Verify schema 8 for pharmacy and 4 for vendor; preserve migration checksums. Secrets, audit rows, support requests and signing-key metadata must satisfy current privilege/immutability tests.

The generated pg_hba draft intentionally omits migrator/backup/monitor rules until identities are approved; archive configuration intentionally fails until pgBackRest is correctly installed/configured. It is **not deployable as-is**. No backup success or runtime least-privilege acceptance is inferred from these examples.

## Keys, support and update staging constraints

Keep TLS, licence Ed25519, release Ed25519, Windows Authenticode, MFA/session and backup-encryption keys separate. Use company-owned MFA accounts, two accountable custodians, minimal CI identity, no private material in Git/state/installer/logs. Runtime receives only the staging key it needs; no CA signing credential or cloud-account root credential on this host.

Initial vendor template has **no release signing key/feed activation**. Operational support is hard-off in production-mode APIs. Testing the consent bridge therefore requires a separately approved, loopback-only ephemeral synthetic support lab; do not weaken the public staging configuration. Similarly, current packaged desktops reject development update trust by design. Update/activation rehearsals use isolated **nonpackaged development desktops** with explicitly separate public test trust; signed installer validation remains manual and deferred to final physical testing. No packaged-customer bypass is added.

The [operations plan](M7C_OPERATIONS.md) defines immutability, monitoring, backups, RPO/RTO proposals, restore and forward-sequence release recovery, plus the Internal→Pilot→Stable approval boundary. These are procedures to validate, not claims of deployed automation. Staging API validation may proceed after approval while physical tests remain deferred, but neither pilot nor production can bypass those final tests.

## Deliverable and boundary

Prepared: source-backed security closure/skip review, measured read-only host inventory, options and budgets, current sourced pricing, local-only template generator, condition-gated new-VM IaC, offline tests, operations/DR/update procedures and a concrete approval/validation checklist. Not done: account/billing changes, DNS/certificates, package installation, live server edits, cloud resources, actual staging or physical deployment, purchases, production enforcement/update enablement. Stop for review before any of them.
