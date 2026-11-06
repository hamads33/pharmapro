"""Offline safety policy. This module does not start processes or send requests.

Decision logic only: not a verified watchdog or permission to run a load test.
"""
from dataclasses import dataclass, field
import math


@dataclass
class SafetyPolicy:
    last_sample: float | None = None
    since: dict[str, float] = field(default_factory=dict)
    swap_intervals: int = 0
    slow_windows: int = 0

    def check(self, now: float, s: dict) -> str | None:
        required = (
            'cpu_percent', 'available_bytes', 'iowait_percent', 'load1',
            'swap_in_pages', 'swap_out_pages', 'pg_used_fraction',
            'maria_used_fraction', 'target_5xx', 'target_timeouts',
            'db_exhaustion', 'unrelated_unhealthy', 'monitoring_valid',
        )
        if not math.isfinite(now) or any(k not in s for k in required):
            return 'invalid telemetry'
        if any(not isinstance(s[k], bool) for k in (
            'db_exhaustion', 'unrelated_unhealthy', 'monitoring_valid')):
            return 'invalid health flag'
        if not s['monitoring_valid']:
            return 'monitoring unavailable'
        if self.last_sample is not None:
            if now <= self.last_sample:
                return 'non-monotonic telemetry'
            if now - self.last_sample > 5:
                return 'stale monitoring'
        self.last_sample = now
        numbers = required[:10]
        if any(isinstance(s[k], bool) or not isinstance(s[k], (int, float))
               or not math.isfinite(s[k]) or s[k] < 0 for k in numbers):
            return 'invalid metric'
        if any(s[k] > 100 for k in ('cpu_percent', 'iowait_percent')):
            return 'invalid percentage'
        if any(s[k] > 1 for k in ('pg_used_fraction', 'maria_used_fraction')):
            return 'invalid connection fraction'
        if s['available_bytes'] < 1024 ** 3:
            return 'memory reserve'
        if s['target_5xx'] > 0:
            return 'target 5xx'
        if s['target_timeouts'] > 0:
            return 'target timeout'
        if s['db_exhaustion'] or max(s['pg_used_fraction'], s['maria_used_fraction']) >= 0.8:
            return 'database capacity'
        if s['unrelated_unhealthy']:
            return 'protected application health'
        for key, value, limit, seconds in (
            ('cpu', s['cpu_percent'], 65, 15),
            ('io', s['iowait_percent'], 10, 15),
            ('load', s['load1'], 1.5, 30),
        ):
            if value > limit:
                self.since.setdefault(key, now)
                if now - self.since[key] >= seconds:
                    return key + ' sustained'
            else:
                self.since.pop(key, None)
        self.swap_intervals = self.swap_intervals + 1 if (
            s['swap_in_pages'] or s['swap_out_pages']) else 0
        if self.swap_intervals >= 2:
            return 'swap activity'
        if s.get('latency_window_complete', False):
            p95 = s.get('p95_ms')
            if not isinstance(p95, (int, float)) or not math.isfinite(p95) or p95 < 0:
                return 'invalid latency telemetry'
            self.slow_windows = self.slow_windows + 1 if p95 > 2000 else 0
            if self.slow_windows >= 2:
                return 'target sustained latency'
        return None
