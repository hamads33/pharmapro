"""Windows local comparison. Run from a disposable apps/api checkout with built dist and reference.ts."""
import psutil,os,secrets,subprocess as sp,time,http.client,json,sys,csv,statistics,pathlib
env=dict(os.environ,OWNER_SESSION_SECRET=secrets.token_hex(32),OWNER_MFA_KEY=secrets.token_hex(32),FIXTURE_COOKIE=secrets.token_urlsafe(32),NODE_ENV='production',PUBLIC_ORIGIN='https://example.test',OWNER_COOKIE_SECURE='1',OWNER_MFA_REQUIRED='1',LOG_LEVEL='silent',ADDR='127.0.0.1:15489',PORT='15489')
assert '/reference_test' in env['DATABASE_URL'] and '127.0.0.1' in env['DATABASE_URL']
sp.run(['node','dist/db/migrate-cli.js'],env=env,check=True)
sp.run(['node','node_modules/tsx/dist/cli.mjs','reference.ts'],env=env,check=True)
out=pathlib.Path(sys.argv[2])
paths=['/health','/owner/v1/overview?from=2026-09-22&to=2026-10-21','/owner/v1/sales?from=2026-09-22&to=2026-10-21&pageSize=25','/owner/v1/inventory/products?filter=all&pageSize=25']
reference={}
for name,cmd in [('legacy',['node','dist/server.js']),('go',[sys.argv[1]])]:
 t=time.perf_counter()
 with sp.Popen(cmd,env=env,stdout=sp.DEVNULL) as proc:
  try:
   p=psutil.Process(proc.pid)
   for i in range(120):
    if proc.poll()!=None:raise RuntimeError('early exit')
    try:
     c=http.client.HTTPConnection('127.0.0.1',15489,timeout=6);c.request('GET','/health');res=c.getresponse();res.read()
     if res.status==200:break
    except OSError: pass
    time.sleep(.05)
   else:raise RuntimeError('readiness')
   cold=time.perf_counter()-t;time.sleep(5);rss=p.memory_info().rss
   cpu=sum(p.cpu_times()[:2]);start=time.perf_counter();times=[];errors=0;peak=rss;diffs=set()
   with (out/(name+'.csv')).open('w',newline='') as f:
    w=csv.writer(f);w.writerow(['path','status','ms','rss'])
    for i in range(120):
     path=paths[i%len(paths)];t=time.perf_counter()
     c.request('GET',path,headers={'Cookie':'pp_owner='+env['FIXTURE_COOKIE']});res=c.getresponse();body=res.read()
     ms=(time.perf_counter()-t)*1000;times.append(ms)
     mem=p.memory_info().rss;peak=max(peak,mem);w.writerow([path,res.status,round(ms,3),mem]);errors+=res.status!=200
     if path!='/health':
      obj=json.loads(body)
      if name=='legacy':reference[path]=obj
      elif obj!=reference[path]:diffs.add(path)
   print(name,dict(cold_s=cold,idle_rss=rss,peak_rss=peak,p50=statistics.median(times),p95=sorted(times)[113],p99=sorted(times)[118],rps=len(times)/(time.perf_counter()-start),cpu_s=sum(p.cpu_times()[:2])-cpu,errors=errors,different_paths=sorted(diffs)))
  finally:
   proc.terminate();proc.wait()

