# Baseline monitor delivery repair

The previous production baseline aborted when the generator lacked fresh telemetry. The remote stderr log was empty; historical complete samples were roughly 2.08 seconds apart. The precise cause of that interruption remains unproven; it must not be reported as a server capacity failure.

The revised bounded collector checks nine local FPM status routes with at most three workers, samples once per second, and records collection duration. Each client-received record is timestamped with the local monotonic clock. The supervisor independently rejects collection >3 seconds, consumer backlog >3 seconds, remote sample age >5 seconds and receipt gaps >5 seconds. Existing resource/error stop conditions remain active. This improves delivery diagnostics without increasing freshness tolerances.

Twelve isolated monitor-only delivery checks returned healthy service flags, maximum receive gap ~1.11 seconds, collection duration ~0.10–0.20 seconds and no stderr failure. An initial subsequent preflight rejected a stale/failed-service combined assertion before any traffic; a separate service check showed healthy services. The retry separates those diagnostics and requires thirty fresh samples before traffic. A short diagnostic pass alone is not proof of long-term reliability.

`baseline-monitor-stream.py` is a read-only remote collector for the already-approved loopback monitoring/DB configuration, not a general public exporter. It queries existing local status/DB counters and logs; it makes no application traffic, data mutations or service changes. Its output includes only site aliases and aggregate metrics. Deploying instrumentation or changing credentials is outside its function.
