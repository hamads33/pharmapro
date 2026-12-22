# Go migration architecture

Two binaries target Linux amd64. Each pharmacy has a dedicated cloud process, credentials and logical database. A separate vendor service signs entitlements with its own Ed25519 key. A distinct optional release key signs updates. The vendor service is shared only within an existing vendor trust domain. Never consolidate unrelated vendors or reuse pharmacy credentials there.

The cloud executable registers syncapi, owner, auth, support and embedded assets on net/http. Owner page handlers use the same read-only repeatable-read queries as the mobile JSON routes. No server-side loopback to render a page. Financial quantities are integer paisa. The sync journal and SQLite client remain authoritative. Legacy migrations are reused with the original filenames, checksums and advisory lock identities. The server does not migrate on startup.

The pool ceiling is four per API and three for licensing. Report handlers admit at most two concurrent report transactions per process and return 503 with Retry-After after one second of contention. The session check uses a single statement and only reads identity fields. A process-local slot serializes owner scrypt operations. GOMEMLIMIT is a GC target, not a hard memory ceiling. Static files are embedded including HTMX 2.0.8 under its bundled license.

Remaining engineering work includes error-equivalence testing, vendor support UI and permissions, a complete configuration migration, release-grade browser and platform coverage, and a sustained capacity verdict.

