#!/usr/bin/env bash
# Execute over verified SSH on the audited host. No installs, writes or probes.
set -euo pipefail
if [[ ${1:-validate} != sample ]]; then
  printf '%s\n' 'Validation only. sample reads /proc; complete reviewed telemetry adapter required.'
  exit 0
fi
python3 - <<'PY'
import json,time
from pathlib import Path
def read():
 c=list(map(int,Path('/proc/stat').read_text().splitlines()[0].split()[1:9]))
 v=dict(l.split() for l in Path('/proc/vmstat').read_text().splitlines())
 n={l.split(':')[0].strip():list(map(int,l.split(':')[1].split())) for l in Path('/proc/net/dev').read_text().splitlines()[2:] if ':' in l and l.split(':')[0].strip()!='lo'}
 return c,v,n
a,va,na=read();start=time.monotonic();time.sleep(1);b,vb,nb=read();elapsed=time.monotonic()-start;total=sum(b)-sum(a)
mem={l.split(':')[0]:int(l.split()[1]) for l in Path('/proc/meminfo').read_text().splitlines() if l.startswith('MemAvailable:')}
print(json.dumps({'timestamp':time.time(),'cpu_percent':100*(1-((b[3]-a[3])+(b[4]-a[4]))/total),'iowait_percent':100*(b[4]-a[4])/total,'available_bytes':mem['MemAvailable']*1024,'load1':float(Path('/proc/loadavg').read_text().split()[0]),'swap_pages':int(vb['pswpin'])-int(va['pswpin'])+int(vb['pswpout'])-int(va['pswpout']),'network_bytes_per_second':{k:{'rx':(v[0]-na.get(k,v)[0])/elapsed,'tx':(v[8]-na.get(k,v)[8])/elapsed} for k,v in nb.items()},'monitoring_complete':False,'missing':['burst_capacity_percent','pg_fraction','maria_fraction','node_event_loop_ms','php_worker_fraction','nginx_connections','http_5xx_delta','latency_p95_ms','protected_healthy','db_exhaustion','query_lock_pool_error_telemetry']}))
PY
