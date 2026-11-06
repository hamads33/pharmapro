"""First-run bootstrap for owner-authorized PRIVATE staging, sent over SSH as root.

Uses previously extracted, isolated Ubuntu PostgreSQL packages. Does not run apt install,
modify /etc/nginx, change firewall rules, or restart existing services. Refuses re-init.
"""
import grp
import json
import os
from pathlib import Path
import pwd
import secrets
import subprocess
import time

ROOT = Path('/opt/pharmapro-staging')
ETC = Path('/etc/pharmapro-staging')
DATA = Path('/var/lib/pharmapro-staging/postgres')
PG = ROOT / 'runtime/postgres/usr/lib/postgresql/16/bin'
LIB = ROOT / 'runtime/postgres/usr/lib/x86_64-linux-gnu'
assert os.geteuid() == 0 and (ROOT / 'MANAGED_BY_PHARMAPRO_STAGING').is_file()
assert not (DATA / 'data').exists(), 'Refusing to reinitialize existing PostgreSQL data'
assert not (ETC / 'credentials.json').exists(), 'Existing staging credentials require inspection'


def run(args, **kwargs):
    return subprocess.run(args, check=True, text=True, capture_output=True, **kwargs)


for role in ['cloud', 'vendor', 'pg', 'proxy']:
    name = 'pharma-stage-' + role
    try:
        existing = pwd.getpwnam(name)
        assert existing.pw_dir == '/nonexistent', 'Reserved username belongs to another installation'
    except KeyError:
        run(['useradd', '--system', '--user-group', '--no-create-home', '--home-dir', '/nonexistent', '--shell', '/usr/sbin/nologin', name])

ETC.mkdir(mode=0o755)
DATA.mkdir(parents=True, mode=0o700)
pg_user = pwd.getpwnam('pharma-stage-pg')
os.chown(DATA, pg_user.pw_uid, pg_user.pw_gid)
pg_env = {**os.environ, 'LD_LIBRARY_PATH': str(LIB)}
run(['runuser', '-u', 'pharma-stage-pg', '--', str(PG / 'initdb'), '-D', str(DATA / 'data'), '-L', str(ROOT / 'runtime/postgres/usr/share/postgresql/16'), '--auth-local=peer', '--auth-host=scram-sha-256', '--encoding=UTF8', '--locale=C.UTF-8'], env=pg_env)
with (DATA / 'data/postgresql.conf').open('a') as f:
    f.write("""
# PharmaPro private staging only
listen_addresses = '127.0.0.1'
port = 55432
unix_socket_directories = '/run/pharmapro-staging-postgres'
shared_buffers = '64MB'
work_mem = '2MB'
max_connections = 30
max_wal_size = '256MB'
min_wal_size = '80MB'
jit = off
archive_mode = off
password_encryption = 'scram-sha-256'
logging_collector = off
""")
(DATA / 'data/pg_hba.conf').write_text('''local all pharma-stage-pg peer
local all all reject
host pharma_stage_cloud pharma_stage_cloud_migrator,pharma_stage_cloud_app 127.0.0.1/32 scram-sha-256
host pharma_stage_vendor pharma_stage_vendor_migrator,pharma_stage_vendor_app 127.0.0.1/32 scram-sha-256
host all all 0.0.0.0/0 reject
host all all ::/0 reject
''')
os.chown(DATA / 'data/pg_hba.conf', pg_user.pw_uid, pg_user.pw_gid)
os.chmod(DATA / 'data/pg_hba.conf', 0o600)

service = f'''[Unit]
Description=PharmaPro private staging PostgreSQL (isolated extracted binaries)
After=network.target

[Service]
Type=simple
User=pharma-stage-pg
Group=pharma-stage-pg
Environment=LD_LIBRARY_PATH={LIB}
ExecStart={PG}/postgres -D {DATA}/data
ExecReload=/bin/kill -HUP $MAINPID
RuntimeDirectory=pharmapro-staging-postgres
RuntimeDirectoryMode=0750
Restart=on-failure
RestartSec=5
TimeoutStopSec=60
KillSignal=SIGINT
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths={DATA} /run/pharmapro-staging-postgres
ProtectHome=true
PrivateTmp=true
MemoryMax=512M
CPUQuota=50%
Nice=10
IOSchedulingClass=idle
TasksMax=64

[Install]
WantedBy=multi-user.target
'''
unit = Path('/etc/systemd/system/pharmapro-staging-postgres.service')
assert not unit.exists(), 'Refusing to replace an existing service'
unit.write_text(service)
run(['systemctl', 'daemon-reload'])
run(['systemctl', 'enable', '--now', 'pharmapro-staging-postgres'])
psql = ['runuser', '-u', 'pharma-stage-pg', '--', str(PG / 'psql'), '-h', '/run/pharmapro-staging-postgres', '-p', '55432', '-U', 'pharma-stage-pg', '-v', 'ON_ERROR_STOP=1', '-qAt']
for _ in range(20):
    attempt = subprocess.run(psql + ['-d', 'postgres', '-c', 'SELECT 1'], env=pg_env, capture_output=True, text=True)
    if attempt.returncode == 0:
        break
    time.sleep(1)
else:
    raise RuntimeError('New private PostgreSQL did not become ready')

credentials = {'roles': {}, 'owner_session': secrets.token_hex(32), 'owner_mfa': secrets.token_hex(32), 'vendor_session': secrets.token_hex(32), 'vendor_mfa': secrets.token_hex(32)}
for kind in ['cloud', 'vendor']:
    database = 'pharma_stage_' + kind
    migrator, app = database + '_migrator', database + '_app'
    for role in [migrator, app]:
        credentials['roles'][role] = secrets.token_hex(24)
        run(psql + ['-d', 'postgres'], input=f"CREATE ROLE {role} LOGIN PASSWORD '{credentials['roles'][role]}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 10;", env=pg_env)
    run(psql + ['-d', 'postgres'], input=f'CREATE DATABASE {database} OWNER {migrator} ENCODING \'UTF8\' TEMPLATE template0;', env=pg_env)
    run(psql + ['-d', database], input=f'REVOKE ALL ON DATABASE {database} FROM PUBLIC; GRANT CONNECT ON DATABASE {database} TO {migrator},{app}; ALTER SCHEMA public OWNER TO {migrator}; REVOKE ALL ON SCHEMA public FROM PUBLIC;', env=pg_env)
    if kind == 'vendor':
        run(psql + ['-d', database], input='CREATE EXTENSION IF NOT EXISTS pgcrypto;', env=pg_env)

path = ETC / 'credentials.json'
path.write_text(json.dumps(credentials))
os.chmod(path, 0o600)
for directory, role in [('keys', 'vendor'), ('tls', 'proxy')]:
    path = ETC / directory
    path.mkdir(mode=0o750)
    os.chown(path, 0, grp.getgrnam('pharma-stage-' + role).gr_gid)
run(['openssl', 'genpkey', '-algorithm', 'ED25519', '-out', str(ETC / 'keys/license-stage.pem')])
os.chown(ETC / 'keys/license-stage.pem', 0, grp.getgrnam('pharma-stage-vendor').gr_gid)
os.chmod(ETC / 'keys/license-stage.pem', 0o640)
run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '90', '-nodes', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', str(ETC / 'tls/localhost.key'), '-out', str(ETC / 'tls/localhost.crt')])
for path in (ETC / 'tls').iterdir():
    os.chown(path, 0, grp.getgrnam('pharma-stage-proxy').gr_gid)
    os.chmod(path, 0o640)
print('Private PostgreSQL ready on loopback 55432; dedicated DB roles created; staging-only TLS/signing keys stored without printing.')
