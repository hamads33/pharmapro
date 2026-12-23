"""Check completed run artifacts and report resource statistics. Requires Python 3.12."""
import csv
import json
import math
from pathlib import Path
import sys

folder, manifest = map(Path, sys.argv[1:])
summary = json.loads((folder / 'summary.json').read_text())
assert __debug__
if not __debug__:
    raise RuntimeError('Assertions required')
assert 86400 <= summary['elapsed'] < 86600
hashes = dict(reversed(line.split()) for line in manifest.read_text().splitlines())
assert summary['api_sha256'] == hashes['api']
assert summary['vendor_sha256'] == hashes['licensing']
assert summary['limits'].splitlines()[:3] == ['536870912', '0', '100000 100000']
assert 'oom_kill 0' in summary['limits'] and 'oom 0' in summary['limits']
assert summary['peak_after_restore'] < 536870912
assert summary['backup_seconds'] > 0 and summary['restore_seconds'] > 0
assert 0 < summary['restored_events'] <= summary['checks'][0]['events']
assert len(summary['checks']) == 3
assert len({x['paisa'] for x in summary['checks']}) == 3
for check in summary['checks']:
    assert check['sales'] >= 650 and check['stock'] > 0
rows = list(csv.DictReader((folder / 'requests.csv').open()))
assert all(r['status'] == '200' for r in rows)
for phase, stats in summary['phases'].items():
    part = [r for r in rows if r['phase'] == phase]
    assert len(part) == stats['requests'] == stats['codes']['200']
    assert {r['instance'] for r in part} == {'1', '2', '3'}
for shop in '123':
    times = sorted(float(r['elapsed']) for r in rows if r['instance'] == shop)
    gap = max(b-a for a,b in zip([0]+times,times+[summary['elapsed']]))
    print(f'Store {shop} max request gap {gap:.3f} seconds')
    assert gap < 15
usage = list(csv.DictReader((folder / 'usage.csv').open()))
assert all(int(r['swap']) == int(r['oom_kill']) == 0 for r in usage)
def delta(key):
    return int(usage[-1][key]) - int(usage[0][key])
assert delta('epoch') >= 86390
print(f"CPU mean over {delta('epoch')} seconds including setup {delta('cpu_usec') / delta('epoch') / 10000:.2f}%")
print(f"Throttle counter delta {delta('throttle_usec') / 1000000:.3f} seconds")
print(f"HTTP {len(rows)} successes, {len(rows)/summary['elapsed']:.4f} per second")
ms = sorted(float(r['ms']) for r in rows)
print('Overall p50/p95/p99 ms', *(ms[math.ceil(q * len(ms)) - 1] for q in (.5,.95,.99)))
print('Idle/peak/after restore MiB', *(round(summary[k]/1048576,2) for k in ['idle_bytes','peak_bytes','peak_after_restore']))
print('PASS')
