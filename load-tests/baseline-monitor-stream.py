import json,time,subprocess,urllib.request,re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
def cmd(a):
 p=subprocess.run(a,capture_output=True,text=True,timeout=2);assert p.returncode==0;return p.stdout.strip()
def snapshot():
 c=list(map(int,Path('/proc/stat').read_text().splitlines()[0].split()[1:9]));v=dict(l.split() for l in Path('/proc/vmstat').read_text().splitlines());return c,v
log=Path('/var/log/nginx/pharmapro-performance.log');offset=log.stat().st_size;inode=log.stat().st_ino
previous=snapshot();last=time.monotonic()
for _ in range(300):
 time.sleep(1);now=time.monotonic();current=snapshot();a,va=previous;b,vb=current;total=sum(b)-sum(a)
 mem={l.split(':')[0]:int(l.split()[1]) for l in Path('/proc/meminfo').read_text().splitlines() if l.startswith(('MemTotal:','MemAvailable:'))}
 def pool_sample(i):
  with urllib.request.urlopen(f'http://127.0.0.1:19090/fpm-{i:02}',timeout=1) as r:d=json.load(r)
  return {'active':d['active processes'],'queue':d['listen queue']}
 with ThreadPoolExecutor(max_workers=3) as executor:
  pools=list(executor.map(pool_sample,range(9)))
 with urllib.request.urlopen('http://127.0.0.1:19090/nginx-status',timeout=1) as r:ng=r.read().decode()
 active=int(re.search(r'Active connections:\s+(\d+)',ng).group(1))
 stat=log.stat();assert stat.st_ino==inode and stat.st_size>=offset and stat.st_size-offset<1048576,'Log rotated/overflow'
 with log.open('rb') as f:f.seek(offset);raw=f.read(stat.st_size-offset)
 offset=stat.st_size;records=[json.loads(l) for l in raw.decode().splitlines() if l]
 maria=dict(l.split('\t',1) for l in cmd(['mariadb','--batch','--skip-column-names','-e',"SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Threads_running','Connection_errors_max_connections','Slow_queries'); SHOW GLOBAL VARIABLES LIKE 'max_connections';"]).splitlines())
 pg=cmd(['sudo','-n','-u','pharma-stage-pg','env','LD_LIBRARY_PATH=/opt/pharmapro-staging/runtime/postgres/usr/lib/x86_64-linux-gnu','/opt/pharmapro-staging/runtime/postgres/usr/lib/postgresql/16/bin/psql','-h','/run/pharmapro-staging-postgres','-p','55432','-d','postgres','-Atc',"SELECT json_build_object('connections',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend'),'active',(SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND state='active'),'max',current_setting('max_connections')::int,'deadlocks',(SELECT coalesce(sum(deadlocks),0) FROM pg_stat_database),'lock_waits',(SELECT count(*) FROM pg_stat_activity WHERE wait_event_type='Lock')); "])
 healthy=all(subprocess.run(['systemctl','is-active','--quiet',n],timeout=1).returncode==0 for n in ['nginx','php8.3-fpm','mariadb','redis-server','pharmapro-staging-cloud','pharmapro-staging-vendor','pharmapro-staging-postgres','pharmapro-staging-proxy'])
 sample={'at':time.time(),'collection_seconds':time.monotonic()-now,'cpu':100*(1-((b[3]-a[3])+(b[4]-a[4]))/total),'iowait':100*(b[4]-a[4])/total,'mem_total_kib':mem['MemTotal'],'available_kib':mem['MemAvailable'],'swap_pages':int(vb['pswpin'])-int(va['pswpin'])+int(vb['pswpout'])-int(va['pswpout']),'load1':float(Path('/proc/loadavg').read_text().split()[0]),'nginx_active':active,'fpm':pools,'maria':maria,'pg':json.loads(pg),'healthy':healthy,'site_log_records':records}
 print(json.dumps(sample),flush=True);previous=current;last=now
