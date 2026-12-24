"""Test-only nginx and licensing helpers for run.py."""
import ipaddress, datetime, pathlib, secrets, ssl, tempfile
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization as ser
from cryptography.hazmat.primitives.asymmetric import ed25519, ec


def provision(docker, execute, query, name, instances, vendor, isolated=False):
    path = pathlib.Path(__file__).resolve().parent
    image = 'nginx:1.27-alpine'
    source = docker('create', image)
    try:
        with tempfile.TemporaryDirectory() as d:
            for f in ['/usr/sbin/nginx','/usr/lib/libpcre2-8.so.0']:
                copy = str(pathlib.Path(d)/pathlib.Path(f).name)
                docker('cp',source+':'+f+('.12.0' if 'pcre' in f else ''),copy)
                docker('cp',copy,name+':'+f)
    finally:
        docker('rm',source)

    def save(filename,data):
        execute('sh','-ec',f'umask 077; cat > /tmp/{filename}; chown postgres /tmp/{filename}',sql=data)
    execute('chmod','755','/usr/sbin/nginx')
    certkey = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME,'localhost')])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject)
            .public_key(certkey.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now-datetime.timedelta(days=1)).not_valid_after(now+datetime.timedelta(days=3))
            .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]),critical=False)
            .sign(certkey, hashes.SHA256()).public_bytes(ser.Encoding.PEM).decode())
    save('tls.pem',cert)
    def pem(key):
        return key.private_bytes(ser.Encoding.PEM,ser.PrivateFormat.PKCS8,ser.NoEncryption()).decode()
    save('tls.key',pem(certkey))
    config = """worker_processes 1;
pid /tmp/nginx.pid;
error_log stderr warn;
events {worker_connections 128;}
http {
access_log off;
client_body_temp_path /tmp/body;
proxy_temp_path /tmp/proxy;
fastcgi_temp_path /tmp/fastcgi;
scgi_temp_path /tmp/scgi;
uwsgi_temp_path /tmp/uwsgi;
client_max_body_size 2m;
ssl_certificate /tmp/tls.pem;
ssl_certificate_key /tmp/tls.key;
"""
    for i in instances:
        config += f"""server {{
listen {18080+i} ssl;
location / {{proxy_pass http://127.0.0.1:{18180+i};}}
location = /vendor-health {{proxy_pass http://127.0.0.1:4100/health;}}
}}
"""
    save('bench.conf',config+'}')
    docker('exec','-u','postgres',name,'nginx','-p','/tmp/','-e','stderr','-c','/tmp/bench.conf')
    if vendor:
        save('vendor.key',pem(ed25519.Ed25519PrivateKey.generate()))
        pw = secrets.token_hex(24)
        query('postgres',f"""CREATE ROLE vendor LOGIN PASSWORD '{pw}';
        CREATE DATABASE vendor OWNER vendor;
        REVOKE CONNECT ON DATABASE vendor FROM PUBLIC;""")
        docker('cp',str(path.parent.parent/'database/license/migrations'),name+':/tmp/vendor-migrations')
        docker('cp',str(vendor),name+':/tmp/vendor')
        execute('chmod','755','/tmp/vendor')
        docker('exec','-u','postgres','-e',f'LICENSE_DATABASE_URL=postgres://vendor:{pw}@127.0.0.1/vendor?sslmode=disable',
               '-e','LICENSE_MIGRATIONS_DIR=/tmp/vendor-migrations',name,'/tmp/vendor','migrate')
        from roles import runtime_url
        env=dict(LICENSE_DATABASE_URL=runtime_url(query, 'vendor', 'license'),
                 LICENSE_SESSION_SECRET=secrets.token_hex(32),LICENSE_MFA_KEY=secrets.token_hex(32),
                 LICENSE_SIGNING_KID='fixture',LICENSE_SIGNING_KEY_FILE='/tmp/vendor.key',
                 LICENSE_ADMIN_ORIGINS='https://localhost',GOMAXPROCS='1',GOMEMLIMIT='48MiB')
        if isolated:
            execute('adduser','-D','-H','licensing')
            execute('chown','licensing','/tmp/vendor.key')
            env['NODE_ENV']='production'
        flags=[]
        for k,v in env.items():
            flags.extend(['-e',k+'='+v])
        docker('exec','-d','-u','licensing' if isolated else 'postgres',*flags,name,'sh','-c','exec /tmp/vendor >/tmp/vendor.log 2>&1')
    return ssl.create_default_context(cadata=cert)


def restore(query,execute):
    query('postgres','create database restored owner shop1; revoke connect on database restored from public;')
    execute('pg_restore','-U','postgres','-d','restored','-e','/tmp/snapshot.dump')
    n=int(query('restored','select accepted_through_seq from sync_installation'))
    assert n>=900 and n%3==0
    log=f"""select count(*),min(seq),max(seq),md5(string_agg(payload_hash,'' order by seq)) from sync_events where seq<={n}"""
    src=query('shop1',log)
    assert src==query('restored',log) and src.startswith(f'{n}|1|{n}|')
    for table,amount in [('sales','total_paisa'),('payments','amount_paisa'),('sale_items','line_total_paisa')]:
        totals=f"select count(*),sum({amount}) from store_{table}"
        assert query('restored',totals)==query('shop1',totals+f' where _seq<={n}')==f'{n//3}|{n//3*10000}'
    return dict(accepted=n,sales=n//3,paisa=n//3*10000)


