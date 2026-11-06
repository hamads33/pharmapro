"""Read-only private staging checks; prints sanitized JSON, no credentials or customer records."""
import hashlib
import json
from pathlib import Path
import ssl
import subprocess
import time
import urllib.request
import urllib.error

BASELINE = Path('/var/backups/pharmapro-staging/predeploy/baseline.json')
baseline = json.loads(BASELINE.read_text())
units = {}
for unit, old in baseline['units'].items():
    now = subprocess.check_output(['systemctl', 'show', unit, '-p', 'MainPID', '-p', 'ActiveEnterTimestamp', '-p', 'ActiveState'], text=True)
    units[unit] = {'unchanged_process_and_start_time': old == now, 'active': 'ActiveState=active' in now}
nginx = {str(p): hashlib.sha256(p.read_bytes()).hexdigest() for p in Path('/etc/nginx').rglob('*') if p.is_file()}
context = ssl._create_unverified_context()  # private localhost certificate only; never a production trust exception
results = []
for port in [19443, 19444]:
    for path in ['/', '/health', '/owner/v1/auth/me' if port == 19443 else '/vendor/v1/auth/me']:
        try:
            with urllib.request.urlopen(f'https://127.0.0.1:{port}{path}', context=context, timeout=10) as response:
                raw = response.read()
                results.append({'port': port, 'path': path, 'status': response.status, 'body': json.loads(raw) if path == '/health' else 'HTML returned'})
        except urllib.error.HTTPError as error:
            results.append({'port': port, 'path': path, 'status': error.code})

stage_units = ['pharmapro-staging-' + role for role in ['postgres', 'cloud', 'vendor', 'proxy']]


def usage():
    result = {}
    for unit in stage_units:
        values = subprocess.check_output(['systemctl', 'show', unit, '-p', 'ActiveState', '-p', 'MemoryCurrent', '-p', 'CPUUsageNSec', '-p', 'NRestarts', '-p', 'MemoryMax', '-p', 'MainPID'], text=True)
        result[unit] = dict(line.split('=', 1) for line in values.strip().splitlines())
    return result


start = usage()
cpu_start = [int(v) for v in Path('/proc/stat').read_text().splitlines()[0].split()[1:]]
started = time.monotonic()
time.sleep(10)
end = usage()
elapsed = time.monotonic() - started
cpu_end = [int(v) for v in Path('/proc/stat').read_text().splitlines()[0].split()[1:]]
total = sum(b-a for a, b in zip(cpu_start[:8], cpu_end[:8]))
idle = (cpu_end[3]-cpu_start[3]) + (cpu_end[4]-cpu_start[4])
for unit in stage_units:
    end[unit]['cpu_percent_of_one_core_sample'] = round((int(end[unit]['CPUUsageNSec'])-int(start[unit]['CPUUsageNSec']))/1e9/elapsed*100, 3)
sizes = {}
for path in ['/opt/pharmapro-staging', '/var/lib/pharmapro-staging', '/etc/pharmapro-staging', '/var/backups/pharmapro-staging']:
    sizes[path] = int(subprocess.check_output(['du', '-sk', path], text=True).split()[0])
listeners = subprocess.check_output(['ss', '-H', '-lnt'], text=True)
private_ports = [line for line in listeners.splitlines() if any(f':{p} ' in line for p in [55432, 14400, 14100, 19443, 19444])]
report = {'existing_services': units, 'existing_nginx_config_unchanged': nginx == baseline['nginx_hashes'], 'private_endpoints': results, 'staging_units': end, 'sample_seconds': round(elapsed, 2), 'whole_host_cpu_busy_percent_sample': round((total-idle)/total*100, 2), 'memory_kib': dict((line.split(':')[0], int(line.split()[1])) for line in Path('/proc/meminfo').read_text().splitlines() if line.split(':')[0] in ['MemTotal', 'MemAvailable', 'SwapTotal', 'SwapFree']), 'disk_df_kib': subprocess.check_output(['df', '-Pk', '/'], text=True).strip().splitlines()[-1].split()[1:5], 'staging_disk_kib': sizes, 'private_listeners': private_ports}
report['runtime_zod_version'] = json.loads(Path('/opt/pharmapro-staging/current/node_modules/zod/package.json').read_text())['version']
report['active_release'] = Path('/opt/pharmapro-staging/current').resolve().name
disabled = urllib.request.Request('https://127.0.0.1:19443/owner/v1/support/read', data=b'{}', headers={'Content-Type': 'application/json'}, method='POST')
try:
    urllib.request.urlopen(disabled, context=context, timeout=5)
    raise AssertionError('Operational support was not disabled')
except urllib.error.HTTPError as error:
    report['operational_support_status'] = error.code
    assert error.code == 503
assert report['runtime_zod_version'] == '4.6.7'
assert all(v['unchanged_process_and_start_time'] and v['active'] for v in units.values()), 'Existing service changed; investigate'
assert report['existing_nginx_config_unchanged'], 'Existing Nginx config changed; investigate'
assert all(v['ActiveState'] == 'active' for v in end.values()), 'Staging unit not active'
assert all('127.0.0.1:' in line for line in private_ports) and len(private_ports) == 5, 'Unexpected staging binding'
assert [r['status'] for r in results] == [200, 200, 401, 200, 200, 401], results
print(json.dumps(report, indent=2))
