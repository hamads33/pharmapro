"""Bounded read-only host sampling; no HTTP probes or raw config/log/command output."""
import os,json,subprocess,time,re,hashlib,statistics,concurrent.futures
from pathlib import Path
def run(args,timeout=8):
 try:
  p=subprocess.run(args,capture_output=True,text=True,timeout=timeout)
  return p.stdout.strip() if p.returncode==0 else None
 except Exception:return None
def sample():
 stat=Path('/proc/stat').read_text().splitlines()[0].split()[1:]
 mem={k:int(v.split()[0]) for k,v in (l.split(':',1) for l in Path('/proc/meminfo').read_text().splitlines()) if k in ['MemTotal','MemAvailable','SwapTotal','SwapFree','Dirty','Writeback']}
 vm={l.split()[0]:int(l.split()[1]) for l in Path('/proc/vmstat').read_text().splitlines() if l.startswith(('pswpin ','pswpout ','pgmajfault '))}
 net={l.split(':')[0].strip():[int(x) for x in l.split(':')[1].split()] for l in Path('/proc/net/dev').read_text().splitlines()[2:] if ':' in l and l.split(':')[0].strip()!='lo'}
 return {'t':time.monotonic(),'cpu':list(map(int,stat[:8])),'mem':mem,'vm':vm,'net':net,'load':list(map(float,Path('/proc/loadavg').read_text().split()[:3]))}
def databases():
 pg='/opt/pharmapro-staging/runtime/postgres/usr/lib/postgresql/16/bin/psql'
 base=['sudo','-n','-u','pharma-stage-pg','env','LD_LIBRARY_PATH=/opt/pharmapro-staging/runtime/postgres/usr/lib/x86_64-linux-gnu',pg,'-h','/run/pharmapro-staging-postgres','-p','55432','-d','postgres','-Atc']
 q="SELECT json_build_object('connections', (SELECT count(*) FROM pg_stat_activity), 'active', (SELECT count(*) FROM pg_stat_activity WHERE state='active'), 'max_connections', current_setting('max_connections'), 'reserved', current_setting('superuser_reserved_connections'), 'deadlocks', (SELECT coalesce(sum(deadlocks),0) FROM pg_stat_database), 'backends', (SELECT coalesce(sum(numbackends),0) FROM pg_stat_database));"
 p=run(base+[q]); m=run(['mariadb','--batch','--skip-column-names','-e',"SHOW GLOBAL STATUS WHERE Variable_name IN ('Threads_connected','Threads_running','Max_used_connections','Aborted_connects','Connection_errors_max_connections','Slow_queries','Questions'); SHOW GLOBAL VARIABLES WHERE Variable_name IN ('max_connections','long_query_time');"])
 return {'postgres':json.loads(p) if p else {'available':False},'mariadb':dict(l.split('\t',1) for l in m.splitlines()) if m else {'available':False}}
def log_summary(paths):
 result=[]
 for i,p in enumerate(sorted(paths)[:25]):
  try:
   f=Path(p)
   if not f.is_file():continue
   with f.open('rb') as h:
    h.seek(max(0,f.stat().st_size-262144));b=h.read(262144)
   lines=b.decode('utf-8',errors='replace').splitlines()[-2000:]
   # Extract only status/optional timing, never request targets or addresses.
   codes=[];timings=[]
   for l in lines:
    m=re.search(r'"\s+(\d{3})\s+\d+',l)
    if m:codes.append(int(m.group(1)))
    t=re.search(r'(?:request_time|rt)[=:]([0-9.]+)',l)
    if t:timings.append(float(t.group(1)))
   result.append({'log_alias':f'log-{i+1:02}','bytes':f.stat().st_size,'mtime_epoch':f.stat().st_mtime,'bounded_tail_records':len(lines),'parsed_http_status_count':len(codes),'tail_5xx':sum(x>=500 for x in codes),'explicit_request_time_samples':len(timings),'explicit_request_time_max_seconds':max(timings) if timings else None})
  except OSError:pass
 return result
configs=[];access=set();error=set();hosts=set();upstreams=set();hashes={}
for p in Path('/etc/nginx').rglob('*'):
 if not p.is_file():continue
 try:s=p.read_text()
 except (OSError,UnicodeError):continue
 hashes[str(p)]=hashlib.sha256(p.read_bytes()).hexdigest()
 for v in re.findall(r'(?m)^\s*server_name\s+([^;]+);',s):hosts.update(v.split())
 for kind,dest in [('access_log',access),('error_log',error)]:
  for v in re.findall(r'(?m)^\s*'+kind+r'\s+([^;\s]+)',s):
   if v.startswith('/') and '$' not in v:dest.add(v)
 for v in re.findall(r'(?m)^\s*(?:proxy_pass|fastcgi_pass)\s+([^;]+);',s):
  # No upstream hostnames or paths are exposed.
  upstreams.add('unix-socket' if 'unix:' in v else 'loopback-tcp' if '127.0.0.1' in v or 'localhost' in v else 'other/configured-upstream')
proc=[]
for d in Path('/proc').iterdir():
 if not d.name.isdigit():continue
 try:
  name=(d/'comm').read_text().strip();status=(d/'status').read_text();rss=re.search(r'VmRSS:\s+(\d+)',status)
  if name not in ['node','nginx','mariadbd','mysqld','postgres','redis-server','apache2'] and not name.startswith(('php-fpm','PM2')):continue
  cg=(d/'cgroup').read_text();unit=re.search(r'/([^/]+\.service)',cg)
  proc.append({'process':name,'pid':int(d.name),'rss_kib':int(rss.group(1)) if rss else 0,'unit_private':unit.group(1) if unit else 'not-system-service'})
 except (OSError,ValueError):pass
unitnames=sorted(set(p['unit_private'] for p in proc)); mapping={n:('pharmapro-staging-'+n.split('pharmapro-staging-')[-1] if n.startswith('pharmapro-staging-') else f'existing-unit-{i+1:02}') for i,n in enumerate(unitnames)}
unitreport=[]
for n in unitnames:
 s=run(['systemctl','show',n,'-p','ActiveState','-p','MemoryCurrent','-p','NRestarts','-p','CPUUsageNSec','-p','ControlGroup']) if n!='not-system-service' else None
 if not s:continue
 props=dict(l.split('=',1) for l in s.splitlines());cg=props.pop('ControlGroup',''); cpu=Path('/sys/fs/cgroup'+cg+'/cpu.stat')
 props['unit']=mapping[n]
 if cpu.is_file():props['cpu_cgroup_stat']=cpu.read_text().splitlines()
 unitreport.append(props)
for p in proc:p['manager_unit']=mapping[p.pop('unit_private')]
db0=databases();logs0=log_summary(access);a=sample();samples=[]
for _ in range(6):
 time.sleep(5);b=sample();dt=b['t']-a['t'];total=sum(b['cpu'])-sum(a['cpu'])
 samples.append({'seconds':round(dt,2),'cpu_busy_percent':round(100*(1-((b['cpu'][3]-a['cpu'][3])+(b['cpu'][4]-a['cpu'][4]))/total),2),'iowait_percent':round(100*(b['cpu'][4]-a['cpu'][4])/total,2),'steal_percent':round(100*(b['cpu'][7]-a['cpu'][7])/total,2),'memory_available_kib':b['mem']['MemAvailable'],'swap_in_pages':b['vm']['pswpin']-a['vm']['pswpin'],'swap_out_pages':b['vm']['pswpout']-a['vm']['pswpout'],'load_1_5_15':b['load'],'network_bytes_per_second':{k:{'rx':round((v[0]-a['net'].get(k,v)[0])/dt,1),'tx':round((v[8]-a['net'].get(k,v)[8])/dt,1)} for k,v in b['net'].items()}});a=b
db1=databases();logs1=log_summary(access)
baseline=json.loads(Path('/var/backups/pharmapro-staging/predeploy/baseline.json').read_text())
unchanged=[]
for n,old in baseline['units'].items():
 now=run(['systemctl','show',n,'-p','MainPID','-p','ActiveEnterTimestamp','-p','ActiveState']);unchanged.append(old==now)
listeners=run(['ss','-H','-lnt']);ports=[]
for l in (listeners or '').splitlines():
 v=l.split()[3];port=v.rsplit(':',1)[-1]
 if port in ['55432','14400','14100','19443','19444']:ports.append(v)
pressure={p.name:p.read_text().strip() for p in Path('/proc/pressure').glob('*')}
journal=run(['journalctl','--since','30 minutes ago','-p','err','--no-pager','-o','json','-n','200'])
errors=0
if journal:
 for l in journal.splitlines():
  try:json.loads(l);errors+=1
  except ValueError:pass
out={'audit_utc':run(['date','-u','+%Y-%m-%dT%H:%M:%SZ']),'scope':'Read-only, no HTTP probes, package installs, restarts, migrations, cache clearing, environment changes or load generation. Hostnames, command lines, raw logs and credentials omitted.','cpu_count':os.cpu_count(),'uptime':run(['uptime','-p']),'memory_kib':a['mem'],'disk_df':run(['df','-h','/']),'disk_inodes':run(['df','-i','/']),'sampling_intervals':samples,'pressure':pressure,'processes':sorted(proc,key=lambda x:x['rss_kib'],reverse=True),'units':unitreport,'web_configuration':{'server_names_count':len(hosts),'upstream_types':sorted(upstreams),'nginx_config_matches_predeploy':hashes==baseline['nginx_hashes'],'public_pharmapro_host_configured':any('pharmapro' in h.lower() for h in hosts),'apache_service_active':run(['systemctl','is-active','apache2']),'private_listeners':ports},'protected_services_count':len(unchanged),'protected_service_pid_start_unchanged':all(unchanged),'database_before':db0,'database_after':db1,'access_logs_before':logs0,'access_logs_after':logs1,'recent_error_priority_journal_records_bounded_200':errors,'socket_summary':run(['ss','-s']),'tools_present':{t:bool(run(['which',t])) for t in ['vmstat','iostat','pidstat','aws','k6','pm2','supervisorctl']},'cloud_metrics':'Lightsail burst credits / CloudWatch CPU/network/disk history not queried; account/metric API access not established. OS steal and cgroup throttling are not burst-credit measurements.','current_http_latency':'NOT MEASURED: user prohibited synthetic HTTP requests in Phase 1; bounded passive log timing available only if explicitly recorded.'}
print(json.dumps(out,indent=2))
