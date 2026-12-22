"""Fixed-memory external workload. Called from run.py inside the isolated fixture lifecycle."""
import csv, datetime, hashlib, json, math, subprocess, threading, time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

CLOCK = time.perf_counter
PRODUCTS = 40
OPEN = 500
SEED = 300
INITIAL = 1 + PRODUCTS * 5
SNAP = INITIAL + 8 * SEED
BATCH = '/sync/v1/batches'
ROUTES = ['/', '/sales?pageSize=25', '/reports', '/inventory', '/owner/v1/auth/me',
          '/sales?q=R', '/reports?granularity=week', '/inventory?filter=in_stock',
          '/owner/v1/inventory/products', '/sync/v1/status', '/vendor-health']
PK = datetime.timezone(datetime.timedelta(hours=5))


class Journal:
    def __init__(self, x, i):
        self.x, self.i = x, i
        self.seq = self.sales = self.paisa = 0
        self.stock = [OPEN] * PRODUCTS
        self.base_price = 1000 + (i*100 if x.duration>=3600 else 0)
        self.batch = []
        self.stamp = (datetime.datetime.now(PK)-datetime.timedelta(days=30)).isoformat(timespec='seconds')
        self.add('users', ['c','Cashier','cashier',1,self.stamp,None,self.stamp])
        for j in range(PRODUCTS):
            p = str(j)
            self.add('products',[p,'Fixture '+p,'10 mg','tablet',None,None,'SKU'+p,'tablets',p,
                                 10,1,self.stamp,'c',self.stamp,'c'])
            self.add('product_units',[p,p,'tablet',1,self.base_price+j,1,1,0])
            self.add('stock_batches',[p,p,'Lot'+p,'2035-10-01',self.stamp])
            self.add('opening_stock_entries',[p,p,p,OPEN,OPEN,p,500,'fixture',self.stamp,'c'])
            self.add('stock_movements',[j+1,p,p,'opening',OPEN,OPEN,p,p,OPEN,None,'c',self.stamp])

    def add(self, table, row):
        spec = self.x.fields[table]
        data = dict(zip(spec['columns'],row,strict=True))
        s = self.seq+len(self.batch)+1
        self.batch.append(dict(seq=s,eventId=f'{s:032x}',table=table,key=str(data[spec['key']]),
                               op='upsert' if spec['mutable'] else 'insert',data=data,
                               origin='snapshot' if s<=SNAP else 'live',createdAt=self.stamp))

    def sale(self):
        self.sales += 1
        n = self.sales
        k = str(n)
        self.stamp = (datetime.datetime.now(PK)-datetime.timedelta(days=max(0,SEED-n)//10)).isoformat(timespec='seconds')
        lines = [(n%PRODUCTS,1),((n+7)%PRODUCTS,1+n%3)]
        price = sum((self.base_price+j)*qty for j,qty in lines)
        discount = 100 if n%4==0 else 0
        total = price-discount
        self.paisa += total
        self.add('sales',[k,n,'R'+k,self.stamp[:10],'c',2,price,discount,0,total,'cash',10000,10000-total,self.stamp])
        for line,(j,qty) in enumerate(lines,1):
            p = str(j)
            ref = k+'-'+str(line)
            movement = PRODUCTS+2*(n-1)+line
            self.stock[j] -= qty
            assert self.stock[j]>=0
            self.add('sale_items',[ref,k,line,p,p,'Fixture '+p,'10 mg','tablet',None,'tablet',1,'tablets',
                                   qty,qty,self.base_price+j,(self.base_price+j)*qty,None])
            self.add('stock_movements',[movement,p,p,'sale',-qty,self.stock[j],ref,p,qty,None,'c',self.stamp])
            self.add('sale_allocations',[ref,k,ref,p,p,'Lot'+p,'2035-10-01',qty,movement])
        self.add('payments',[k,k,'cash',total,10000,10000-total,self.stamp,'c'])

    def payload(self):
        return dict(protocol=1,specVersion=1,installationId=f'{self.i:032x}',appVersion='fixture',
                    localSchemaVersion=1,snapshotThroughSeq=SNAP,events=self.batch)

    def submit(self, replay=False):
        data = self.payload()
        n = len(self.batch)
        if replay:
            # Acknowledgement lost after commit. Replay the unchanged batch exactly once.
            assert self.x.request(self.i,BATCH,data)[0]==200
        status,b = self.x.request(self.i,BATCH,data)
        assert status==200 and json.loads(b)==dict(acceptedThroughSeq=self.seq+n,stored=0 if replay else n,
                                                    duplicates=n if replay else 0),(status,b[:150])
        self.seq += n
        self.batch = []
        return status,b

    def seed(self):
        self.submit()
        for _ in range(SEED//30):
            for _ in range(30):
                self.sale()
            self.submit()
        assert self.seq==SNAP
        assert self.x.request(self.i,'/owner/v1/auth/me',other=True)[0]==401
        self.sale()
        data = self.payload()
        for e in data['events']: e['seq']+=1
        status,b = self.x.request(self.i,BATCH,data)
        assert status==409 and json.loads(b)['expectedSeq']==self.seq+1
        for e in data['events']: e['seq']-=1
        self.submit(replay=True)

    def verify(self):
        db = 'shop'+str(self.i)
        r = self.x.query(db,"""select accepted_through_seq,(select count(*) from sync_events),
          (select count(*) from store_sales),(select count(*) from store_sale_items),
          (select count(*) from store_sale_allocations),(select count(*) from store_stock_movements),
          (select sum(total_paisa) from store_sales),(select sum(amount_paisa) from store_payments),
          (select sum(line_total_paisa) from store_sale_items)-(select sum(discount_paisa) from store_sales),
          (select count(*) from sync_integrity_issues),
          (select count(*) from store_sales s where total_paisa<>(select sum(amount_paisa) from store_payments where sale_id=s.id)
           or subtotal_paisa<>(select sum(line_total_paisa) from store_sale_items where sale_id=s.id))
          from sync_installation""")
        n = self.sales
        assert list(map(int,r.split('|')))==[self.seq,self.seq,n,2*n,2*n,PRODUCTS+2*n,self.paisa,self.paisa,self.paisa,0,0],r
        stock = self.x.query(db,"select quantity_base from store_batch_balances order by batch_id::int")
        assert list(map(int,stock.splitlines()))==self.stock
        return dict(instance=self.i,sales=n,events=self.seq,paisa=self.paisa,stock=sum(self.stock),
                    db_bytes=int(self.x.query(db,'select pg_database_size(current_database())')))


class Summary:
    def __init__(self):
        self.hist=Counter()
        self.codes=Counter()

    def add(self,ms,status):
        self.hist[min(math.ceil(ms),60000)]+=1
        self.codes[status]+=1

    def result(self):
        n=sum(self.codes.values())
        def percentile(q):
            ct=0
            for bucket in sorted(self.hist):
                ct+=self.hist[bucket]
                if ct>=q*n: return bucket
        return dict(requests=n,codes=dict(self.codes),p50=percentile(.50),p95=percentile(.95),p99=percentile(.99))


def run(x):
    assert x.count==3 and x.vendor and x.duration>=60 and __debug__
    shops=[Journal(x,i) for i in x.instances]
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda shop:shop.seed(),shops))
    output=x.output
    duration=x.duration
    long=duration>=3600
    heartbeat=60 if long else 5
    idle=int(x.execute('cat','/sys/fs/cgroup/memory.current'))
    totals={p:Summary() for p in ['routine','stress','recovery']}
    lock=threading.Lock()
    start=CLOCK()
    epoch=time.time()
    stress_at=duration/2- min(60,duration/6)
    recover_at=duration/2+min(60,duration/6)
    stop=threading.Event()
    def phase(elapsed):
        return 'routine' if elapsed<stress_at else 'stress' if elapsed<recover_at else 'recovery'

    with (output/'requests.csv').open('x',newline='') as f:
        writer=csv.writer(f)
        writer.writerow(['elapsed','instance','phase','route','status','bytes','ms'])
        def worker(shop,lane):
            j=lane
            due=0
            while not stop.is_set():
                elapsed=CLOCK()-start
                if elapsed>=duration: return
                current=phase(elapsed)
                if lane and current!='stress':
                    if current=='recovery': return
                    stop.wait(max(0,stress_at-elapsed))
                    continue
                write=lane==0 and elapsed>=due
                route=BATCH if write else ROUTES[j%len(ROUTES)]
                t=CLOCK()
                try:
                    if write:
                        shop.sale()
                        status,data=shop.submit()
                        due=elapsed+(240 if long else 4)
                    else:
                        status,data=x.request(shop.i,route,hx=j%len(ROUTES) in (1,2,5,6,7))
                        j+=1
                except (OSError,x.http.client.HTTPException):
                    status,data=0,b''
                    if write: raise
                ms=(CLOCK()-t)*1000
                with lock:
                    writer.writerow([round(elapsed,3),shop.i,current,route,status,len(data),round(ms,3)])
                    totals[current].add(ms,status)
                period=0 if lane else (5 if long else .4)
                stop.wait(max(0,t+period-CLOCK()))

        def backup():
            if stop.wait(max(0,duration/2-(CLOCK()-start))): return
            t=CLOCK()
            x.execute('sh','-ec','pg_dump -U postgres -Fc shop1 >/tmp/snapshot.dump; pg_restore -l /tmp/snapshot.dump >/dev/null')
            return CLOCK()-t

        with ThreadPoolExecutor(20) as pool:
            jobs=[pool.submit(worker,s,lane) for lane in range(6) for s in shops]
            dump=pool.submit(backup)
            try:
                with (output/'heartbeat.jsonl').open('x') as log:
                    while CLOCK()-start<duration:
                        for j in jobs+[dump]:
                            if j.done(): j.result()
                        with lock:
                            f.flush()
                            progress=dict(epoch=time.time(),elapsed=CLOCK()-start,
                                          phases={k:v.result() for k,v in totals.items()})
                        progress['sample']=x.execute('tail','-1','/tmp/usage.csv')
                        print(json.dumps(progress),file=log,flush=True)
                        stop.wait(min(heartbeat,max(0,duration-(CLOCK()-start))))
            finally:
                stop.set()
            for j in jobs: j.result()
            backup_seconds=dump.result()
    elapsed=CLOCK()-start
    x.docker('cp',x.name+':/tmp/usage.csv',str(output/'usage.csv'))
    result=dict(epoch=epoch,elapsed=elapsed,idle_bytes=idle,backup_seconds=backup_seconds,
                stress_start=stress_at,recovery_start=recover_at,phases={k:v.result() for k,v in totals.items()},
                peak_bytes=int(x.execute('cat','/sys/fs/cgroup/memory.peak')),
                api_sha256=hashlib.file_digest(x.api.open('rb'),'sha256').hexdigest(),
                vendor_sha256=hashlib.file_digest(x.vendor.open('rb'),'sha256').hexdigest(),
                checks=[s.verify() for s in shops],
                limits=x.execute('sh','-c','cd /sys/fs/cgroup; cat memory.max memory.swap.max cpu.max memory.events'))
    t=CLOCK()
    x.query('postgres','create database restored owner shop1; revoke connect on database restored from public;')
    x.execute('pg_restore','-U','postgres','-d','restored','-e','/tmp/snapshot.dump')
    n=int(x.query('restored','select accepted_through_seq from sync_installation'))
    assert SNAP<=n<=shops[0].seq and (n-INITIAL)%8==0
    for table in ['sync_events','store_sales','store_sale_items','store_sale_allocations','store_payments','store_stock_movements']:
        field='seq' if table=='sync_events' else '_seq'
        sql=f"select count(*),encode(sha256(convert_to(string_agg(to_jsonb(r)::text,',' order by {field}),'UTF8')),'hex') from {table} r"
        assert x.query('restored',sql)==x.query('shop1',sql+f' where {field}<={n}'),table
    remaining=x.query('restored','select batch_id,quantity_base from store_batch_balances order by batch_id')
    assert remaining==x.query('shop1',f'select batch_id,sum(quantity_base) from store_stock_movements where _seq<={n} group by batch_id order by batch_id')
    result.update(restored_events=n,restore_seconds=CLOCK()-t,peak_after_restore=int(x.execute('cat','/sys/fs/cgroup/memory.peak')))
    print(result)
    (output/'summary.json').write_text(json.dumps(result,indent=2)+'\n')
    for phase_name in ['routine','recovery']:
        assert set(totals[phase_name].codes)=={200},phase_name

