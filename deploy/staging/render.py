"""Local draft generation only. No shell, network, SSH, cloud SDK or service operations."""
import argparse
import ipaddress
import json
from pathlib import Path
import re


def render(config):
    if set(config) != {"environment", "base_domain", "operator_cidr"} or config["environment"] != "staging":
        raise ValueError("Only the documented staging fields are supported")
    domain = config["base_domain"]
    if not isinstance(domain, str) or len(domain) > 190 or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", domain):
        raise ValueError("Use a lowercase DNS base domain, never a URL or template expression")
    cidr = ipaddress.ip_network(config["operator_cidr"], strict=True)
    if cidr.version != 4 or cidr.prefixlen < 24:
        raise ValueError("Operator IPv4 CIDR must be /24 or narrower")
    files = {}
    headers = '''add_header Strict-Transport-Security "max-age=300" always;
  add_header X-Content-Type-Options nosniff always;
  add_header X-Frame-Options DENY always;
  add_header Referrer-Policy no-referrer always;
  add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;'''
    nginx = ['# DRAFT ONLY. Review collision, certificates, allowlists and nginx -t before any approved installation.']
    for name, api, port, app in [("owner", "api", 14400, "admin-web"), ("vendor", "license", 14100, "license-admin")]:
        api_host, web_host = f"{api}.{domain}", f"{name}.{domain}"
        for host in [api_host, web_host]:
            nginx.append(f'''server {{
  listen 80;
  server_name {host};
  return 301 https://{host}$request_uri;
}}
server {{
  listen 443 ssl http2;
  server_name {host};
  ssl_certificate /etc/pharmapro-staging/tls/fullchain.pem;
  ssl_certificate_key /etc/pharmapro-staging/tls/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  allow {cidr};
  deny all;
  {headers}''')
            if host == api_host:
                nginx.append(f'''  client_max_body_size 3m;
  location / {{
    proxy_pass http://127.0.0.1:{port};
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_read_timeout 60s;
  }}
}}''')
            else:
                nginx.append(f'''  root /opt/pharmapro-staging/current/apps/{app}/dist;
  add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src https://{api_host}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" always;
  location / {{ try_files $uri /index.html; }}
}}''')
    files["nginx.conf.draft"] = "\n".join(nginx) + "\n"
    for role, app, memory in [("cloud", "api", 384), ("vendor", "license-server", 384)]:
        files[f"pharmapro-staging-{role}.service.draft"] = f'''[Unit]
Description=PharmaPro isolated staging {role} (not production)
After=network-online.target postgresql@16-pharmapro-staging.service
Wants=network-online.target

[Service]
Type=simple
User=pharma-stage-{role}
Group=pharma-stage-{role}
WorkingDirectory=/opt/pharmapro-staging/current/apps/{app}
EnvironmentFile=/etc/pharmapro-staging/{role}.env
ExecStart=/opt/pharmapro-staging/runtime/node/bin/node dist/server.js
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
LockPersonality=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=
MemoryMax={memory}M
CPUQuota=50%
TasksMax=64

[Install]
WantedBy=multi-user.target
'''
    files["cloud.env.example"] = f'''NODE_ENV=production
HOST=127.0.0.1
PORT=14400
DATABASE_URL=postgres://pharma_stage_cloud_app:REPLACE_IN_SECRET_STORE@127.0.0.1:55432/pharma_stage_cloud
OWNER_SESSION_SECRET=REPLACE_IN_SECRET_STORE
OWNER_MFA_KEY=REPLACE_WITH_DISTINCT_SECRET
OWNER_MFA_REQUIRED=1
OWNER_COOKIE_SECURE=1
OWNER_SUPPORT_ENABLED=0
OWNER_CASHIER_REPORTS=0
CORS_ORIGINS=https://owner.{domain}
TRUST_PROXY=1
'''
    files["vendor.env.example"] = f'''NODE_ENV=production
HOST=127.0.0.1
PORT=14100
LICENSE_DATABASE_URL=postgres://pharma_stage_vendor_app:REPLACE_IN_SECRET_STORE@127.0.0.1:55432/pharma_stage_vendor
LICENSE_ADMIN_ORIGINS=https://vendor.{domain}
LICENSE_SESSION_SECRET=REPLACE_IN_SECRET_STORE
LICENSE_MFA_KEY=REPLACE_WITH_DISTINCT_SECRET
LICENSE_COOKIE_SECURE=1
LICENSE_OWNER_CONNECTIONS={{}}
LICENSE_SIGNING_KID=k_stage_only
LICENSE_SIGNING_KEY_FILE=/etc/pharmapro-staging/keys/license-stage.pem
TRUST_PROXY=1
# No release signing key/feed enabled by this draft.
'''
    files["web-build.env.example"] = f'''VITE_API_BASE_URL=https://api.{domain}
VITE_LICENSE_API_URL=https://license.{domain}
'''
    files["postgresql.conf.draft"] = '''# Dedicated 16/pharmapro-staging cluster only; never the existing MariaDB or another PG cluster.
listen_addresses = '127.0.0.1'
port = 55432
password_encryption = 'scram-sha-256'
shared_buffers = '128MB'
work_mem = '4MB'
max_connections = 40
archive_mode = on
archive_timeout = '60s'
# FAIL CLOSED until approved pgBackRest configuration and repository exist.
archive_command = 'pgbackrest --stanza=pharmapro-staging archive-push %p'
'''
    files["pg_hba.conf.draft"] = '''# Review with the dedicated cluster administrator. No public network rules.
local all postgres peer
host pharma_stage_cloud pharma_stage_cloud_app 127.0.0.1/32 scram-sha-256
host pharma_stage_vendor pharma_stage_vendor_app 127.0.0.1/32 scram-sha-256
# Migrator and backup/monitor roles require separate, explicitly approved rules.
host all all 0.0.0.0/0 reject
host all all ::/0 reject
'''
    files["postgresql-staging-limits.conf.draft"] = '''# Drop-in ONLY for postgresql@16-pharmapro-staging.service, never postgresql.service or existing services.
[Service]
MemoryMax=768M
CPUQuota=50%
'''
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    files = render(json.loads(args.config.read_text(encoding="utf-8")))
    # Never overwrite an existing deployment/configuration directory.
    args.output.mkdir(parents=True, exist_ok=False)
    for name, content in files.items():
        (args.output / name).write_bytes(content.encode("utf-8"))
    print(f"Rendered {len(files)} LOCAL DRAFT files. Nothing installed or deployed.")


if __name__ == "__main__":
    main()
