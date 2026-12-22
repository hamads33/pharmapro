"""Apply the actual runtime grants after migrations in the disposable cluster."""
from pathlib import Path
import secrets


def runtime_url(query, db, domain):
    role = db + '_runtime'
    secret = secrets.token_hex(24)
    query('postgres', f"""CREATE ROLE {role} LOGIN NOINHERIT PASSWORD '{secret}';
        GRANT CONNECT ON DATABASE {db} TO {role};""")
    grants = Path(__file__).resolve().parents[2] / 'database' / domain / 'roles.sql'
    query(db, f"SET ROLE {db};\n\\set app_role {role}\n" + grants.read_text(encoding='utf8'))
    writable = query(db, f"SELECT has_table_privilege('{role}', 'schema_migrations', 'UPDATE')")
    if writable != 'f':
        raise RuntimeError('unexpected migration ledger access')
    return f'postgres://{role}:{secret}@127.0.0.1/{db}?sslmode=disable'
