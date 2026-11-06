import unittest
from safety_policy import SafetyPolicy


def healthy(**changes):
    return dict(cpu_percent=1, available_bytes=2 * 1024 ** 3,
                iowait_percent=0, load1=0.1, swap_in_pages=0,
                swap_out_pages=0, pg_used_fraction=0.1,
                maria_used_fraction=0.1, target_5xx=0, target_timeouts=0,
                db_exhaustion=False, unrelated_unhealthy=False,
                monitoring_valid=True, **changes)


class PolicyTests(unittest.TestCase):
    def test_healthy(self):
        p = SafetyPolicy()
        for t in range(0, 121, 2):
            self.assertIsNone(p.check(t, healthy()))

    def test_immediate_stops(self):
        cases = {'available_bytes': 1024 ** 3 - 1, 'target_5xx': 1,
                 'target_timeouts': 1, 'db_exhaustion': True,
                 'unrelated_unhealthy': True, 'monitoring_valid': False,
                 'pg_used_fraction': 0.8, 'maria_used_fraction': 0.8}
        for key, value in cases.items():
            with self.subTest(key=key):
                s = healthy(); s[key] = value
                self.assertIsNotNone(SafetyPolicy().check(0, s))

    def test_sustained_boundaries(self):
        for key, value, limit in [('cpu_percent', 66, 15),
                                  ('iowait_percent', 11, 15), ('load1', 1.6, 30)]:
            p = SafetyPolicy(); s = healthy(); s[key] = value
            for t in range(limit):
                self.assertIsNone(p.check(t, s))
            self.assertIsNotNone(p.check(limit, s))

    def test_transient_resets(self):
        p = SafetyPolicy(); s = healthy(); s['cpu_percent'] = 70
        for t in range(14): self.assertIsNone(p.check(t, s))
        self.assertIsNone(p.check(14, healthy()))
        for t in range(15, 30): self.assertIsNone(p.check(t, s))

    def test_stale_and_reordered(self):
        for next_t in [0, -1, 5.1]:
            p = SafetyPolicy(); p.check(0, healthy())
            self.assertIsNotNone(p.check(next_t, healthy()))

    def test_swap_requires_consecutive_intervals(self):
        p = SafetyPolicy(); s = healthy(); s['swap_out_pages'] = 1
        self.assertIsNone(p.check(0, s)); self.assertIsNone(p.check(2, healthy()))
        self.assertIsNone(p.check(4, s)); self.assertIsNotNone(p.check(6, s))

    def test_latency_windows(self):
        p = SafetyPolicy(); s = healthy()
        s.update(latency_window_complete=True, p95_ms=2001)
        self.assertIsNone(p.check(0, s)); self.assertIsNotNone(p.check(2, s))

    def test_invalid_metric(self):
        for value in [None, float('nan'), float('inf'), -1, True, '1']:
            s = healthy(); s['cpu_percent'] = value
            self.assertIsNotNone(SafetyPolicy().check(0, s))

    def test_missing_telemetry(self):
        s = healthy(); del s['load1']
        self.assertIsNotNone(SafetyPolicy().check(0, s))

    def test_health_flags_fail_closed(self):
        for key in ['db_exhaustion', 'unrelated_unhealthy', 'monitoring_valid']:
            for value in ['false', 0, None]:
                s = healthy(); s[key] = value
                self.assertIsNotNone(SafetyPolicy().check(0, s))


if __name__ == '__main__':
    unittest.main()
