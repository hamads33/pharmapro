# Release decision

Hold deployment. Local branch migration/go-htmx. The Go implementation was built from the source now in f8639375eabaa40f250770991c853043e554c747. The role rehearsal is at d4603c72fba2d3b29043eb487bad60a232dc5527. BUILD-SHA256SUMS identifies the Linux test archive contents. SHA256SUMS identifies the earlier 8a3d3fd endurance build, before the support forms changed. No deployment or publication is authorized.

| Gate | Decision | Evidence still needed |
|---|---|---|
| Functional parity | BLOCKED | Close unverified entries in [matrix](FEATURE_PARITY_MATRIX.csv), including composed routes and negative responses |
| Desktop compatibility | BLOCKED | Identify released build, validate installer, licensing, real devices, archives and offline recovery. Baseline failures remain |
| Mobile compatibility | BLOCKED | Source API checks passed. Signed release and physical platform checks outstanding |
| Web functionality | BLOCKED | Complete vendor browser, accessibility, navigation and error path comparisons |
| Data and financial integrity | BLOCKED | Synthetic figures matched. Rehearse historical upgrade and rollback on representative scrubbed restores |
| Security | BLOCKED | Role separation passed. Complete [security review](SECURITY_REVIEW.md) and dependency assessment |
| Resource target | FAIL | Burst exceeded CPU capacity and produced recovery errors. Host headroom unverified |
| Endurance | BLOCKED | Require complete duration, no routine errors and verified final figures |
| Operations | BLOCKED | Encrypted remote recovery, systemd upgrade and reversal unverified |
| CI/build | FAIL | Linux builds pass. Baseline desktop and Electron failures, lint and omitted platform checks remain |

## Rehearse in isolation

Use a fresh checkout on Linux amd64 with Go 1.27.2, Docker, OpenSSL, Python 3.12 and the dependencies in [benchmark instructions](../../goapp/bench/README.md). Run from repository root. Do not set test DSNs to live databases.

```sh
set -eu
cd goapp
tmp=$(mktemp -d)
go mod verify
go test -count=1 ./...
go vet ./...
sh ops/build.sh "$tmp/release"
sh ops/integration.sh
python3 -B bench/run.py "$tmp/release/api" 90 3 "$tmp/short" "$tmp/release/licensing" phased
```

For an independent endurance trial use an unused output path and duration 86400 in place of 90. Compare binary hashes whenever source changes. The short run must report errors even when overload is expected. For client comparisons see [owner checks](../../goapp/owner/evidence/README.md), [client tests](CLIENT_TESTS.txt), [baseline](BASELINE.md) and [test register](TEST_REGISTER.csv).

Review [architecture](ARCHITECTURE.md), [configuration](CONFIG_REFERENCE.md), [host procedure](DEPLOYMENT_RUNBOOK.md), [backup](BACKUP_RESTORE.md) and [rollback](MIGRATION_AND_ROLLBACK.md). Keep legacy binaries, compatible database snapshots and signing keys available. Fence writers before switching. Stop and reconcile on any mismatch. Never restore an older journal under active clients.
