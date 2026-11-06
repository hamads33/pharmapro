"""Linux generator supervisor and shared non-bursting rate broker. Default validate only."""
import argparse,ctypes,json,math,os,signal,subprocess,threading,time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path

parser=argparse.ArgumentParser()
parser.add_argument('--execute',action='store_true');parser.add_argument('--config',required=True)
parser.add_argument('--telemetry',help='Generator-local reviewed executable emitting one complete JSON sample')
parser.add_argument('--evidence-dir',default='run-evidence');parser.add_argument('--port',type=int,default=18765)
args=parser.parse_args();cfg=json.loads(Path(args.config).read_text())
if not args.execute:
 print('Validation only: no traffic, telemetry or k6 process launched.');raise SystemExit(0)
assert os.name=='posix' and args.telemetry and os.path.isfile(args.telemetry)
assert cfg['authorizationReference'] and cfg['environment'] in ['production','isolated-staging']
assert 0<cfg['globalRps']<=100 and 1<=cfg['totalUsers']<=600
if cfg['environment']=='production':assert cfg['totalUsers']<=2 and cfg['globalRps']<=0.2
else:assert cfg['isolatedEquivalentEnvironmentVerified'] and cfg['productionIsolationVerified']
assert os.environ.get('CONFIRM')=='RUN-'+cfg['environment']
sites={s['id']:s for s in cfg['sites']};assert len(sites)==len(cfg['sites'])
for s in sites.values():assert s['authorized'] and s['authorizationReference'] and 0<s['rps']<=cfg['globalRps'] and all(e['safeReadOnlyVerified'] for e in s['endpoints'])
out=Path(args.evidence_dir);out.mkdir(exist_ok=False)
state={'ready':False,'at':0,'reason':None};lock=threading.Lock();last_global=0.;last_site={};stop=threading.Event();since={};swap=0;child=None
def fail(reason):
 with lock:state.update(ready=False,reason=reason)
 stop.set()
 if child is not None and child.poll() is None:
  try:os.killpg(child.pid,signal.SIGTERM)
  except ProcessLookupError:pass
def sample():
 global swap
 p=subprocess.run([args.telemetry],capture_output=True,text=True,timeout=4,check=True);s=json.loads(p.stdout);now=time.monotonic()
 numeric=['timestamp','cpu_percent','available_bytes','iowait_percent','load1','swap_pages','burst_capacity_percent','pg_fraction','maria_fraction','node_event_loop_ms','php_worker_fraction','nginx_connections','http_5xx_delta','latency_p95_ms']
 for k in numeric:
  assert isinstance(s.get(k),(int,float)) and not isinstance(s[k],bool) and math.isfinite(s[k]) and s[k]>=0,'Missing/invalid '+k
 assert abs(time.time()-s['timestamp'])<5,'Telemetry timestamp stale'
 assert isinstance(s.get('network_bytes_per_second'),dict) and s['network_bytes_per_second'],'Network telemetry unavailable'
 assert isinstance(s.get('database_analysis'),dict) and s['database_analysis'].get('complete') is True,'Query/lock/pool/error telemetry unavailable'
 assert s.get('monitoring_complete') is True and s.get('protected_healthy') is True and s.get('db_exhaustion') is False,'Health unavailable/unhealthy'
 assert s['available_bytes']>=1024**3 and s['burst_capacity_percent']>=20,'Memory/burst reserve'
 assert s['iowait_percent']<=10 and max(s['pg_fraction'],s['maria_fraction'])<0.8,'IO/DB limit'
 assert s['http_5xx_delta']==0 and s['latency_p95_ms']<=2000,'Errors/latency'
 assert s['node_event_loop_ms']<=100 and s['php_worker_fraction']<0.8,'Worker saturation'
 swap=swap+1 if s['swap_pages'] else 0;assert swap<2,'Swap activity'
 for key,limit,period in [('cpu_percent',65,15),('load1',1.5,20)]:
  if s[key]>limit:
   since.setdefault(key,now);assert now-since[key]<period,key+' sustained'
  else:since.pop(key,None)
 with (out/'telemetry.jsonl').open('a') as f:f.write(json.dumps(s)+'\n')
 with lock:state.update(ready=True,at=now)
def watch():
 while not stop.is_set():
  try:sample()
  except Exception as e:fail(type(e).__name__+': '+str(e));return
  stop.wait(0.5)
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*_):pass
 def do_POST(self):
  global last_global
  status=503
  try:
   length=int(self.headers.get('Content-Length','0'));assert 0<length<=512 and self.path=='/permit'
   s=json.loads(self.rfile.read(length))['site'];assert s in sites
   with lock:
    now=time.monotonic()
    if state['ready'] and not stop.is_set() and now-state['at']<5:
     if now-last_global>=1/cfg['globalRps'] and now-last_site.get(s,0)>=1/sites[s]['rps']:
      last_global=now;last_site[s]=now;status=200
     else:status=429
  except Exception:status=400
  self.send_response(status);self.end_headers()
 def do_GET(self):self.send_response(405);self.end_headers()
server=ThreadingHTTPServer(('127.0.0.1',args.port),Handler);server.daemon_threads=True
threading.Thread(target=server.serve_forever,daemon=True).start()
try:
 sample() # mandatory complete preflight before spawning any generator
 threading.Thread(target=watch,daemon=True).start()
 def guard():
  parent=os.getppid();assert ctypes.CDLL(None).prctl(1,signal.SIGKILL,0,0,0)==0
  if os.getppid()!=parent:os.kill(os.getpid(),signal.SIGKILL)
 env={**os.environ,'EXECUTE':'YES','K6_NO_USAGE_REPORT':'true','TARGETS':str(Path(args.config).resolve()),'PERMIT_URL':f'http://127.0.0.1:{args.port}'}
 base=Path(__file__).parent
 with (out/'k6.log').open('w') as log:
  child=subprocess.Popen(['k6','run','--out','json='+str((out/'metrics.jsonl').resolve()),str(base/'k6-multi-site.js')],env=env,stdout=log,stderr=log,start_new_session=True,preexec_fn=guard)
  start=time.monotonic();maximum=130 if cfg['environment']=='production' else 1200*cfg['durationScale']+10
  while child.poll() is None:
   if stop.is_set() or time.monotonic()-state['at']>5 or time.monotonic()-start>maximum:
    fail(state['reason'] or 'Stale telemetry/deadline');break
   time.sleep(0.1)
except BaseException as e:fail(str(e))
finally:
 stop.set();server.shutdown()
 if child is not None:
  try:child.wait(timeout=1)
  except subprocess.TimeoutExpired:os.killpg(child.pid,signal.SIGKILL);child.wait(timeout=1)
 (out/'stop.json').write_text(json.dumps({'reason':state['reason'],'child_exit':child.returncode if child else None,'traffic_launched':child is not None},indent=2))
print(json.dumps({'reason':state['reason'],'evidence':str(out)}))
raise SystemExit(1 if state['reason'] else 0)
