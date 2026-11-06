"""Activate a hash-verified private staging bundle; never edits the existing Nginx service.

Input: archive path under /tmp/pharmapro-stage-* and its SHA256. Requires setup_host.py.
All generated credentials stay in root-owned staging files; stdout contains no secrets.
"""
import grp
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile

ROOT = Path('/opt/pharmapro-staging')
ETC = Path('/etc/pharmapro-staging')
archive = Path(sys.argv[1])
assert archive.parent == Path('/tmp') and archive.name.startswith('pharmapro-stage-')
assert hashlib.sha256(archive.read_bytes()).hexdigest() == sys.argv[2]
assert os.geteuid() == 0 and (ROOT / 'MANAGED_BY_PHARMAPRO_STAGING').exists()
release = ROOT / 'releases/14f462f'
assert not release.exists() and not (ROOT / 'current').exists(), 'Inspect the existing release before replacing anything'
release.mkdir(parents=True)
with tarfile.open(archive) as source:
    source.extractall(release, filter='data')
(ROOT / 'current').symlink_to(release, target_is_directory=True)
credentials = json.loads((ETC / 'credentials.json').read_text())


def run(args, **kwargs):
    result = subprocess.run(args, text=True, capture_output=True, **kwargs)
    if result.returncode:
        raise RuntimeError(f'Command failed: {args[0]}: {result.stderr[-1500:]}')
    return result.stdout


def db_url(kind, role):
    name = f'pharma_stage_{kind}_{role}'
    return f"postgres://{name}:{credentials['roles'][name]}@127.0.0.1:55432/pharma_stage_{kind}"


cloud = {'NODE_ENV': 'production', 'HOST': '127.0.0.1', 'PORT': '14400', 'DATABASE_URL': db_url('cloud', 'app'), 'OWNER_SESSION_SECRET': credentials['owner_session'], 'OWNER_MFA_KEY': credentials['owner_mfa'], 'OWNER_MFA_REQUIRED': '1', 'OWNER_COOKIE_SECURE': '1', 'OWNER_SUPPORT_ENABLED': '0', 'OWNER_CASHIER_REPORTS': '0', 'CORS_ORIGINS': 'https://localhost:19443', 'TRUST_PROXY': '1', 'LOG_LEVEL': 'warn'}
vendor = {'NODE_ENV': 'production', 'HOST': '127.0.0.1', 'PORT': '14100', 'LICENSE_DATABASE_URL': db_url('vendor', 'app'), 'LICENSE_SESSION_SECRET': credentials['vendor_session'], 'LICENSE_MFA_KEY': credentials['vendor_mfa'], 'LICENSE_COOKIE_SECURE': '1', 'LICENSE_ADMIN_ORIGINS': 'https://localhost:19444', 'LICENSE_OWNER_CONNECTIONS': '{}', 'LICENSE_SIGNING_KID': 'k_stage_only', 'LICENSE_SIGNING_KEY_FILE': str(ETC / 'keys/license-stage.pem'), 'TRUST_PROXY': '1', 'LOG_LEVEL': 'warn'}
for role, values in [('cloud', cloud), ('vendor', vendor)]:
    path = ETC / f'{role}.env'
    assert not path.exists(), 'Existing environment must be preserved'
    path.write_text('\n'.join(f'{k}={v}' for k, v in values.items()) + '\n')
    path.chmod(0o600)

print(run(['/usr/bin/node', str(release / 'apps/api/dist/db/migrate-cli.js')], env={**os.environ, **cloud, 'DATABASE_URL': db_url('cloud', 'migrator')}, cwd=release))
print(run(['/usr/bin/node', str(release / 'apps/license-server/dist/cli.js'), 'migrate'], env={**os.environ, **vendor, 'LICENSE_DATABASE_URL': db_url('vendor', 'migrator')}, cwd=release))
pg_root = ROOT / 'runtime/postgres'
pg_env = {**os.environ, 'LD_LIBRARY_PATH': str(pg_root / 'usr/lib/x86_64-linux-gnu')}
psql = ['runuser', '-u', 'pharma-stage-pg', '--', str(pg_root / 'usr/lib/postgresql/16/bin/psql'), '-h', '/run/pharmapro-staging-postgres', '-p', '55432', '-U', 'pharma-stage-pg', '-v', 'ON_ERROR_STOP=1', '-qAt']
for kind, schema in [('cloud', 'postgres'), ('vendor', 'license')]:
    run(psql + ['-d', f'pharma_stage_{kind}', '-v', f'app_role=pharma_stage_{kind}_app', '-f', str(release / f'database/{schema}/roles.sql')], env=pg_env)

# Licence key is staging-only and is never added to any desktop production trust set.
for action, args in [('register-key', ['k_stage_only', str(ETC / 'keys/license-stage.pem')]), ('activate-key', ['k_stage_only'])]:
    run(['/usr/bin/node', str(release / 'apps/license-server/dist/cli.js'), action, *args], env={**os.environ, **vendor, 'LICENSE_DATABASE_URL': db_url('vendor', 'migrator')}, cwd=release)

for role, app in [('cloud', 'api'), ('vendor', 'license-server')]:
    unit = Path(f'/etc/systemd/system/pharmapro-staging-{role}.service')
    assert not unit.exists()
    unit.write_text(f'''[Unit]
Description=PharmaPro private staging {role}
After=pharmapro-staging-postgres.service
Requires=pharmapro-staging-postgres.service

[Service]
Type=simple
User=pharma-stage-{role}
Group=pharma-stage-{role}
WorkingDirectory={release}/apps/{app}
EnvironmentFile={ETC}/{role}.env
ExecStart=/usr/bin/node dist/server.js
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=
MemoryMax=384M
CPUQuota=25%
Nice=10
TasksMax=64

[Install]
WantedBy=multi-user.target
''')

conf = '''pid /run/pharmapro-staging-proxy/nginx.pid;
error_log stderr warn;
worker_processes 1;
events { worker_connections 128; }
http {
  include /etc/nginx/mime.types;
  default_type application/octet-stream;
  access_log off;
  client_body_temp_path /run/pharmapro-staging-proxy/client;
  proxy_temp_path /run/pharmapro-staging-proxy/proxy;
  fastcgi_temp_path /run/pharmapro-staging-proxy/fastcgi;
  uwsgi_temp_path /run/pharmapro-staging-proxy/uwsgi;
  scgi_temp_path /run/pharmapro-staging-proxy/scgi;
  sendfile on;
'''
for port, app, prefix, backend in [(19443, 'admin-web', '/owner/', 14400), (19444, 'license-admin', '/vendor/', 14100)]:
    conf += f'''  server {{
    listen 127.0.0.1:{port} ssl;
    server_name localhost;
    ssl_certificate {ETC}/tls/localhost.crt;
    ssl_certificate_key {ETC}/tls/localhost.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    root {release}/apps/{app}/dist;
    index index.html;
    client_max_body_size 3m;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy no-referrer always;
    add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" always;
    location {prefix} {{
      proxy_pass http://127.0.0.1:{backend};
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-For $remote_addr;
      proxy_set_header X-Forwarded-Proto https;
      proxy_hide_header Strict-Transport-Security;
    }}
    location = /health {{ proxy_hide_header Strict-Transport-Security; proxy_pass http://127.0.0.1:{backend}/health; }}
    location / {{ try_files $uri /index.html; }}
  }}
'''
conf += '}\n'
(ETC / 'private-nginx.conf').write_text(conf)
unit = Path('/etc/systemd/system/pharmapro-staging-proxy.service')
assert not unit.exists()
unit.write_text(f'''[Unit]
Description=PharmaPro private loopback HTTPS proxy (independent of nginx.service)
After=pharmapro-staging-cloud.service pharmapro-staging-vendor.service
Wants=pharmapro-staging-cloud.service pharmapro-staging-vendor.service

[Service]
Type=simple
User=pharma-stage-proxy
Group=pharma-stage-proxy
RuntimeDirectory=pharmapro-staging-proxy
RuntimeDirectoryMode=0750
ExecStart=/usr/sbin/nginx -c {ETC}/private-nginx.conf -g "daemon off;"
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/run/pharmapro-staging-proxy
ProtectHome=true
PrivateTmp=true
MemoryMax=64M
CPUQuota=10%
Nice=10
TasksMax=16

[Install]
WantedBy=multi-user.target
''')
run(['systemctl', 'daemon-reload'])
for role in ['cloud', 'vendor', 'proxy']:
    run(['systemctl', 'enable', '--now', f'pharmapro-staging-{role}.service'])
print('Private staging activated; only PharmaPro units started. Existing Nginx/service configurations were not changed or reloaded.')
