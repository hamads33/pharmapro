"""First-run private runtime extraction. No apt install or package-manager hooks.

Run as root only after explicit deployment authorization. Refuses an existing staging root.
Ubuntu package signatures/checksums are handled by apt's trusted local package indexes.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tarfile

root = Path('/opt/pharmapro-staging')
assert os.geteuid() == 0 and not root.exists(), 'Existing staging root requires inspection'
root.mkdir(mode=0o755)
(root / 'MANAGED_BY_PHARMAPRO_STAGING').write_text('Private staging; not existing business applications\n')
backup = Path('/var/backups/pharmapro-staging/predeploy')
backup.mkdir(parents=True, mode=0o700)
with tarfile.open(backup / 'nginx-before.tar.gz', 'w:gz') as archive:
    archive.add('/etc/nginx', arcname='nginx')
os.chmod(backup / 'nginx-before.tar.gz', 0o600)
# Baseline is private: unit names and virtual-host configuration are not public evidence.
units = subprocess.check_output(['systemctl', 'list-units', '--type=service', '--state=running', '--no-legend', '--plain'], text=True)
names = [line.split()[0] for line in units.splitlines() if line.strip()]
state = {u: subprocess.check_output(['systemctl', 'show', u, '-p', 'MainPID', '-p', 'ActiveEnterTimestamp', '-p', 'ActiveState'], text=True) for u in names}
configs = {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in Path('/etc/nginx').rglob('*') if p.is_file()}
(backup / 'baseline.json').write_text(json.dumps({'units': state, 'nginx_hashes': configs}, indent=2))
os.chmod(backup / 'baseline.json', 0o600)
runtime = root / 'runtime/postgres'
runtime.mkdir(parents=True)
downloads = root / 'package-downloads'
downloads.mkdir()
subprocess.run(['apt-get', 'download', 'postgresql-16=16.15-0ubuntu0.24.04.1', 'postgresql-client-16=16.15-0ubuntu0.24.04.1', 'libpq5=16.15-0ubuntu0.24.04.1'], cwd=downloads, check=True)
for package in downloads.glob('*.deb'):
    subprocess.run(['dpkg-deb', '-x', str(package), str(runtime)], check=True)
env = {**os.environ, 'LD_LIBRARY_PATH': str(runtime / 'usr/lib/x86_64-linux-gnu')}
for name in ['postgres', 'initdb', 'psql']:
    subprocess.run([str(runtime / 'usr/lib/postgresql/16/bin' / name), '--version'], env=env, check=True)
print('Extracted private PostgreSQL runtime; no global installation, default cluster or service restart.')
