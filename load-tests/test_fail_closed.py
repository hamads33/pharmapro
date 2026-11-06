"""Offline supervisor gates: no external network or generator executable required."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class Gates(unittest.TestCase):
    def test_invalid_adapter_never_spawns_generator(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            cfg = json.loads(Path('targets.example.json').read_text())
            cfg.update(authorizationReference='offline-fixture',
                       isolatedEquivalentEnvironmentVerified=True,
                       productionIsolationVerified=True)
            for site in cfg['sites']:
                site.update(authorized=True, authorizationReference='offline-fixture')
                for endpoint in site['endpoints']:
                    endpoint['safeReadOnlyVerified'] = True
            target = root/'targets.json'; target.write_text(json.dumps(cfg))
            result = subprocess.run([sys.executable, '-B', 'watchdog.py', '--execute',
                '--config', str(target), '--telemetry', '/bin/echo',
                '--evidence-dir', str(root/'evidence'), '--port', '18769'],
                env={**os.environ, 'CONFIRM':'RUN-isolated-staging'}, capture_output=True, text=True, timeout=8)
            self.assertNotEqual(result.returncode, 0)
            stop = json.loads((root/'evidence/stop.json').read_text())
            self.assertFalse(stop['traffic_launched'])
            self.assertIsNone(stop['child_exit'])
            self.assertIn('Expecting value', stop['reason'])

    def test_default_validation(self):
        result = subprocess.run([sys.executable, '-B', 'watchdog.py', '--config',
                                 'targets.example.json'], capture_output=True, text=True, timeout=3)
        self.assertEqual(result.returncode, 0)
        self.assertIn('no traffic', result.stdout)


if __name__ == '__main__':
    unittest.main()
