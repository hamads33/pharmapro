"""Hash-verified replacement of ONLY the private staging release. No schema changes."""
from pathlib import Path
import hashlib
import os
import ssl
import subprocess
import sys
import tarfile
import time
import urllib.request

root = Path('/opt/pharmapro-staging')
assert (root / 'MANAGED_BY_PHARMAPRO_STAGING').exists()
artifact = Path(sys.argv[1])
assert artifact.parent == Path('/tmp') and artifact.name.startswith('pharmapro-stage-')
assert hashlib.sha256(artifact.read_bytes()).hexdigest() == sys.argv[2]
release = root / 'releases/14f462f-zod467'
assert not release.exists()
release.mkdir()
with tarfile.open(artifact) as archive:
    archive.extractall(release, filter='data')
current = root / 'current'
assert current.is_symlink() and current.resolve().is_relative_to(root / 'releases')
old = current.resolve()
for role in ['cloud', 'vendor']:
    unit = Path(f'/etc/systemd/system/pharmapro-staging-{role}.service')
    text = unit.read_text()
    assert 'PharmaPro private staging' in text
    unit.write_text(text.replace(str(old / 'apps'), str(current / 'apps')))
conf = Path('/etc/pharmapro-staging/private-nginx.conf')
conf.write_text(conf.read_text().replace(str(old / 'apps'), str(current / 'apps')))
next_link = root / 'current.next'
assert not next_link.exists()
next_link.symlink_to(release, target_is_directory=True)
os.replace(next_link, current)
units = ['pharmapro-staging-cloud', 'pharmapro-staging-vendor', 'pharmapro-staging-proxy']
subprocess.run(['systemctl', 'daemon-reload'], check=True)
subprocess.run(['systemctl', 'restart', *units], check=True)
context = ssl._create_unverified_context()
try:
    for _ in range(20):
        try:
            for port in [19443, 19444]:
                with urllib.request.urlopen(f'https://127.0.0.1:{port}/health', context=context, timeout=3) as response:
                    assert response.status == 200
            break
        except Exception:
            time.sleep(1)
    else:
        raise RuntimeError('Patched private services failed health checks')
except Exception:
    rollback = root / 'current.rollback'
    rollback.symlink_to(old, target_is_directory=True)
    os.replace(rollback, current)
    subprocess.run(['systemctl', 'restart', *units], check=True)
    raise
print('Patched staging release healthy. Restarted only three PharmaPro services; PostgreSQL/data and existing applications unchanged.')
