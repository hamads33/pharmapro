"""Local disposable cgroup smoke benchmark. Python 3.12, Docker Linux, static ./api."""
import concurrent.futures as futures
import csv, datetime, hashlib, http.client, json, math, pathlib, secrets, statistics
import subprocess, sys, time

path = pathlib.Path(__file__).resolve().parent
api = pathlib.Path(sys.argv[1]).resolve()
duration = int(sys.argv[2])
count = int(sys.argv[3])
output = pathlib.Path(sys.argv[4])
output.mkdir(parents=True, exist_ok=True)
assert 1 <= count <= 3 and duration >= 10 and api.is_file()
name = 'pharma-fixture-' + secrets.token_hex(5)
instances = list(range(1,count+1))
cookies = {i:secrets.token_urlsafe(32) for i in instances}
devices = {i:secrets.token_urlsafe(32) for i in instances}
passwords = {i:secrets.token_hex(24) for i in instances}
seq = {i:0 for i in instances}
ports = {}
extended = len(sys.argv)>5
vendor = pathlib.Path(sys.argv[5]).resolve() if extended and sys.argv[5]!='-' else None
isolated = sys.argv[6:] == ['isolated']
if isolated and (not vendor or count != 3 or not __debug__):
    raise ValueError('isolated requires three stores, licensing and assertions')
tls = None
if extended:
    from extended import provision,restore
fields = json.loads((path.parent/'syncapi/contracts.json').read_text())['tables']

def docker(*args, sql=None):
    proc=subprocess.run(['docker',*args], input=sql, text=True, encoding='utf8', stdout=subprocess.PIPE)
    if proc.returncode: raise RuntimeError('Docker '+args[0]+' failed')
    return proc.stdout.strip()

def execute(*cmd, sql=None):
    return docker('exec','-i',name,*cmd,sql=sql)

def query(db,sql):
    return execute('psql','-X','-qAt','-U','postgres','-v','ON_ERROR_STOP=1','-d',db,sql=sql)

def launch(i):
    db=f'shop{i}'
    port=18080+i
    ports[i]=int(docker('port',name,str(port)).split(':')[-1])
    query('postgres',f"""CREATE ROLE {db} LOGIN PASSWORD '{passwords[i]}';
        CREATE DATABASE {db} OWNER {db};
        REVOKE CONNECT ON DATABASE {db} FROM PUBLIC;""")
    env=dict(NODE_ENV='test',DATABASE_URL=f'postgres://{db}:{passwords[i]}@127.0.0.1/{db}?sslmode=disable',
             ADDR=f'127.0.0.1:{port+100}' if extended else f'0.0.0.0:{port}',OWNER_SESSION_SECRET=secrets.token_hex(32),
             OWNER_MFA_KEY=secrets.token_hex(32),PUBLIC_ORIGIN=f'http://127.0.0.1:{ports[i]}',
             OWNER_COOKIE_SECURE='0',OWNER_MFA_REQUIRED='0',OWNER_CASHIER_REPORTS='1',
             GOMEMLIMIT='48MiB',GOMAXPROCS='1',PG_MIGRATIONS_DIR='/tmp/migrations')
    if isolated:
        env.update(NODE_ENV='production',OWNER_COOKIE_SECURE='1',OWNER_MFA_REQUIRED='1',
                   PUBLIC_ORIGIN=f'https://127.0.0.1:{ports[i]}')
    flags=['-u','postgres']
    for k,v in env.items():
        flags.extend(['-e',k+'='+v])
    docker('exec',*flags,name,'/tmp/api','migrate')
    from roles import runtime_url
    flags[flags.index("DATABASE_URL="+env["DATABASE_URL"])] = "DATABASE_URL="+runtime_url(query, db, 'postgres')
    query(db,f"""INSERT INTO owner_accounts(id,email,display_name)
          VALUES(gen_random_uuid(),'fixture{i}@example.invalid','Fixture {i}');
        INSERT INTO owner_sessions(id_hash,account_id,expires_at)
          SELECT sha256(convert_to('{cookies[i]}','utf8')),id,now()+interval '7 days' FROM owner_accounts;
        INSERT INTO sync_installation(installation_id) VALUES('{i:032x}');
        INSERT INTO sync_devices(id,installation_id,name,secret_hash,status)
          VALUES('{i:032x}','{i:032x}','Fixture',sha256(convert_to('{devices[i]}','utf8')),'active');""")
    if isolated:
        execute('adduser','-D','-H',db)
        flags[1]=db
    docker('exec','-d',*flags,name,'sh','-c',f'exec /tmp/api >/tmp/shop{i}.log 2>&1')
    if isolated:
        from enrollment import enroll
        enroll(sys.modules[__name__], i)
    for _ in range(80):
        try:
            if request(i,'/owner/v1/auth/me')[0]!=200:
                time.sleep(.2)
                continue
            return
        except OSError:
            time.sleep(.1)
    raise RuntimeError('startup failed')

def request(i,route,body=None,hx=False,other=False):
    c=http.client.HTTPSConnection('127.0.0.1',ports[i],timeout=10,context=tls) if extended else http.client.HTTPConnection('127.0.0.1',ports[i],timeout=10)
    try:
        headers={'Cookie':'pp_owner='+cookies[(i%count+1) if other else i]}
        if hx: headers['HX-Request']='true'
        if body:
            headers.update({'Authorization':f'Bearer 00000000-0000-0000-0000-{i:012x}.'+devices[i],
                            'Content-Type':'application/json'})
        c.request('POST' if body else 'GET',route,json.dumps(body) if body else None,headers)
        r=c.getresponse()
        return r.status,r.read()
    finally:
        c.close()

def batch(i,n):
    now=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5)))
    events=[]
    for j in range(seq[i]//3+1,seq[i]//3+1+n):
        k=str(j)
        stamp=(now-datetime.timedelta(days=j%28 if n>1 else 0)).isoformat(timespec='seconds')
        rows={'sales':[k,j,'R'+k,stamp[:10],'c',1,10000,0,0,10000,'cash',10000,0,stamp],
              'sale_items':[k,k,1,'p','u','Fixture','10mg','tablet',None,'unit',1,'units',1,1,10000,10000,None],
              'payments':[k,k,'cash',10000,10000,0,stamp,'c']}
        for table,values in rows.items():
            s=seq[i]+len(events)+1
            events.append(dict(seq=s,eventId=f'{s:032x}',table=table,key=k,op='insert',origin='live',
                               data=dict(zip(fields[table]['columns'],values,strict=True)),createdAt=stamp))
    return dict(protocol=1,specVersion=1,installationId=f'{i:032x}',appVersion='fixture',
                localSchemaVersion=1,snapshotThroughSeq=900,events=events)

def upload(i,n):
    data=batch(i,n)
    status,result=request(i,'/sync/v1/batches',data)
    if status!=200: raise RuntimeError((status,result[:150]))
    seq[i]+=3*n
    assert json.loads(result)==dict(acceptedThroughSeq=seq[i],duplicates=0,stored=3*n)
    return status,result

def seed(i):
    for _ in range(3): upload(i,100)
    if count>1: assert request(i,'/owner/v1/auth/me',other=True)[0]==401

def traffic(i):
    routes=['/','/sales?pageSize=10','/reports','/inventory','/owner/v1/auth/me','/sync/v1/batches',
            '/sales?q=R','/reports?granularity=week','/owner/v1/inventory/products','/sync/v1/status']
    if vendor: routes.append('/vendor-health')
    rows=[]
    while time.monotonic()<stop:
        t=time.monotonic()
        j=len(rows)%len(routes)
        r=routes[j]
        try:
            status,b=upload(i,1) if j==5 else request(i,r,hx=j in (1,2,6,7))
        except Exception as e:
            print(type(e).__name__,r)
            status,b=0,b''
        rows.append((round(t-start,3),i,r,status,len(b),round((time.monotonic()-t)*1000,3)))
        time.sleep(max(0,t+.25-time.monotonic()))
    return rows

def verify(i):
    n=seq[i]//3
    db=f'shop{i}'
    check=query(db,"""SELECT (SELECT count(*) FROM sync_events),accepted_through_seq,
        (SELECT count(*) FROM store_sales),(SELECT sum(total_paisa) FROM store_sales),
        (SELECT sum(line_total_paisa) FROM store_sale_items),(SELECT sum(amount_paisa) FROM store_payments),
        (SELECT count(*) FROM sync_integrity_issues) FROM sync_installation""")
    assert check=='|'.join(map(str,[3*n,3*n,n,n*10000,n*10000,n*10000,0])),check
    return dict(sales=n,paisa=n*10000,db_bytes=int(query(db,"select pg_database_size(current_database())")))

monitor="""cd /sys/fs/cgroup
echo epoch,current,peak,swap,cpu_usec,throttle_usec,oom_kill >/tmp/usage.csv
while true;do
 echo "$(date +%s),$(cat memory.current),$(cat memory.peak),$(cat memory.swap.current),$(awk '/^usage_usec /{print $2}' cpu.stat),$(awk '/^throttled_usec /{print $2}' cpu.stat),$(awk '/^oom_kill /{print $2}' memory.events)" >> /tmp/usage.csv
 sleep 1
done"""
args=['run','--rm','-d','--name',name,'--memory=512m','--memory-swap=512m','--cpus=1',
      '-e','POSTGRES_PASSWORD='+secrets.token_hex(24)]
for i in instances: args.extend(['-p',f'127.0.0.1::{18080+i}'])
docker(*args,'postgres:16-alpine','-c','shared_buffers=32MB','-c','work_mem=1MB',
       '-c','max_connections=30','-c','maintenance_work_mem=16MB','-c','max_parallel_workers_per_gather=0')
try:
    docker('cp',str(api),name+':/tmp/api')
    docker('cp',str(path.parent.parent/'database/postgres/migrations'),name+':/tmp/migrations')
    execute('chmod','755','/tmp/api')
    execute('sh','-ec','until pg_isready -h 127.0.0.1 -U postgres;do sleep .2;done')
    if extended: tls=provision(docker,execute,query,name,instances,vendor,isolated)
    for i in instances: launch(i)
    docker('exec','-d',name,'sh','-c',monitor)
    if isolated or sys.argv[6:]==['phased']:
        import endurance
        endurance.run(sys.modules[__name__])
        sys.exit(0)
    with futures.ThreadPoolExecutor(max_workers=count) as pool:
        list(pool.map(seed,instances))
        time.sleep(5)
        idle=int(execute('cat','/sys/fs/cgroup/memory.current'))
        epoch=time.time()
        start=time.monotonic()
        stop=start+duration
        jobs=[pool.submit(traffic,i) for i in instances]
        time.sleep(duration/2)
        backup_start=time.monotonic()
        execute('sh','-ec','pg_dump -U postgres -Fc shop1 >/tmp/snapshot.dump; pg_restore -l /tmp/snapshot.dump >/dev/null')
        backup_s=time.monotonic()-backup_start
        rows=sorted(row for job in jobs for row in job.result())
        seconds=time.monotonic()-start
    with (output/'requests.csv').open('w',newline='') as f:
        writer=csv.writer(f)
        writer.writerow(['elapsed','instance','route','status','bytes','ms'])
        writer.writerows(rows)
    usage=execute('cat','/tmp/usage.csv')
    (output/'usage.csv').write_text(usage+'\n')
    metrics=list(csv.DictReader(usage.splitlines()))
    latency=sorted(r[-1] for r in rows)
    result=dict(instances=count,api_sha256=hashlib.sha256(api.read_bytes()).hexdigest(),
        epoch=epoch,elapsed=seconds,requests=len(rows),errors=sum(r[3]!=200 for r in rows),
        rps=len(rows)/seconds,idle_bytes=idle,peak_bytes=int(metrics[-1]['peak']),
        p50=statistics.median(latency),p95=latency[math.ceil(.95*len(rows))-1],p99=latency[math.ceil(.99*len(rows))-1],
        backup_seconds=backup_s,checks=[verify(i) for i in instances],
        limits=execute('sh','-c','cd /sys/fs/cgroup; cat memory.max memory.swap.max cpu.max memory.events'),
        image=docker('inspect','--format','{{.Image}}',name))
    if extended:
        result['nginx_image']=docker('image','inspect','--format','{{.Id}}','nginx:1.27-alpine')
        result['vendor_sha256']=hashlib.sha256(vendor.read_bytes()).hexdigest() if vendor else None
        t=time.monotonic()
        result['restore']=restore(query,execute)
        result['restore_seconds']=time.monotonic()-t
        result['peak_after_restore']=int(execute('cat','/sys/fs/cgroup/memory.peak'))
        result['memory_after_restore']=execute('cat','/sys/fs/cgroup/memory.events')
    print(result)
    (output/'summary.json').write_text(json.dumps(result,indent=2)+'\n')
    if result['errors']: raise RuntimeError("HTTP errors")
finally:
    docker('rm','-f',name)




