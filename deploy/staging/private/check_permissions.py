"""Non-destructive permission probes against the two NEW staging databases only."""
import json
import os
from pathlib import Path
import subprocess

root = Path('/opt/pharmapro-staging/runtime/postgres')
secret = json.loads(Path('/etc/pharmapro-staging/credentials.json').read_text())
psql = root / 'usr/lib/postgresql/16/bin/psql'
lib = root / 'usr/lib/x86_64-linux-gnu'
results = []
for kind, other in [('cloud', 'vendor'), ('vendor', 'cloud')]:
    role = f'pharma_stage_{kind}_app'
    env = {**os.environ, 'LD_LIBRARY_PATH': str(lib), 'PGPASSWORD': secret['roles'][role]}
    base = [str(psql), '-h', '127.0.0.1', '-p', '55432', '-U', role, '-v', 'ON_ERROR_STOP=1', '-qAt']
    own = f'pharma_stage_{kind}'
    ok = subprocess.run(base + ['-d', own, '-c', 'SELECT 1'], env=env, capture_output=True, text=True)
    assert ok.returncode == 0
    cross = subprocess.run(base + ['-d', f'pharma_stage_{other}', '-c', 'SELECT 1'], env=env, capture_output=True, text=True)
    assert cross.returncode != 0
    probes = ['CREATE TABLE public.__stage_permission_probe(id int)', "UPDATE schema_migrations SET checksum='forbidden'"]
    probes += ["UPDATE owner_support_audit SET action='forbidden'", "DELETE FROM owner_support_access_requests"] if kind == 'cloud' else ["UPDATE license_audit SET action='forbidden'", "UPDATE signing_keys SET status='retired'"]
    for sql in probes:
        # Even an unexpectedly successful write is rolled back; no existing records are changed.
        result = subprocess.run(base + ['-d', own, '-c', 'BEGIN; ' + sql + '; ROLLBACK;'], env=env, capture_output=True, text=True)
        assert result.returncode != 0 and 'permission denied' in result.stderr, f'Unexpected permission result for {kind}'
    results.append({'runtime': kind, 'own_database_select': True, 'cross_database_denied': True, 'ddl_denied': True, 'migration_ledger_denied': True, 'audit_and_security_metadata_denied': True})
print(json.dumps(results, indent=2))
