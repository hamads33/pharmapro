# Controlled-load preparation: not runnable

`safety_policy.py` is offline decision logic only. It has no HTTP client, process launcher, SSH connection or production side effects. It is **not an independent watchdog**, a complete test harness, or permission to generate traffic.

Run its local standard-library checks with:

```text
python -B -m unittest discover -s deploy/staging/loadtest -p test_safety_policy.py -v
```

Current result: 10 tests passed on Windows/Python 3.12. These test boundaries, persistence windows, invalid/stale telemetry and failure signals. They do not verify production telemetry, child-process termination, watchdog death, parent death, wall-time cutoff or protected-site health. No k6 test was installed or run.

Follow-up: `verify_local_stop.py` passed six additional stop-path cases in a local Linux container with `--network none`, read-only filesystem and only an ephemeral `/tmp`: low-memory, monitoring-loss, 5xx, stale telemetry, hard deadline and supervisor death. Recorded dummy-child termination times for the four signal cases were 0.16–1.23 ms. An unrelated dummy process survived each case. No network traffic or production process was involved. The follow-up verifies dummy process-group termination and Linux parent-death protection only; **live telemetry, k6 integration and per-site health remain unverified**. It does not make this folder a runnable production test harness.

The owner clarified that the eventual scenario must include other sites' visitors as well as pharmacy traffic. This clarification supersedes the assumption that a PharmaPro-only baseline describes the requested final workload; it does not supply safe endpoint inventory, representative visit traces or a verified watchdog. The earlier confirmation question was **not answered with approval for the precise PharmaPro-only baseline**. Do not infer that stage's approval.

The mixed-traffic model must distinguish:

- Existing real visitors: observe passively; their traffic is part of the baseline.
- Synthetic browsing sessions: separately reviewed per-site read-only paths, weighted pacing, bounded global request rate, small responses, zero cross-host redirects and no form submissions, login, checkout, mail, payment, mutations or external integrations.
- Pharmacy synchronization: separately authorized writes using synthetic data in isolated staging databases, not client production records. Current cloud deployment supports one checkout installation; a 10/20/30-store simulation needs a reviewed tenant/deployment topology.

One hundred simultaneous sessions per site is not a specified HTTP rate. If a session issued one request per minute, 100 sessions would average 1.67 requests/s **per site**, before page assets or follow-on calls. That is an illustrative assumption, not measured user behavior or an authorized load. It already exceeds the original 0.5 RPS total ceiling for even one site. Do not silently substitute this for the approved safety limits or automatically raise those limits.

Before any mixed live test, review site inventory and passive health/latency/error sources, historical 5xx, recent daytime/burst metrics, fixed endpoint allowlists, TLS and generator access, and agreed aggregate/per-site ceilings. Implement and offline-verify the full independent supervisor/watchdog and human stop path. Then present the concrete first-stage settings for approval. If reliable per-site health cannot be observed without changes, remain stopped and propose separately approved observability or isolated copies.

See [read-only audit and gated plan](../../../docs/SHARED_SERVER_PHASE1_AUDIT_AND_LOAD_TEST_PLAN.md). Current status: **NO SYNTHETIC TRAFFIC GENERATED; execution blocked by incomplete safety prerequisites and unresolved first-stage scope**. Server settings, client sites, database records and MFA/credentials are unchanged.
