// Run from the legacy apps/api workspace using node --import tsx.
// Only read from a disposable synthetic fixture database. Redirect stdout to a private test file.
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const load = path => import(pathToFileURL(resolve('src', path+'.ts')));
const {createPool}=await load('db/pool');
const {OwnerReports}=await load('owner/reports');
if(!process.env.OWNER_TEST_DATABASE_URL) throw Error('Specify an isolated fixture database');
const db=createPool(process.env.OWNER_TEST_DATABASE_URL);
try {
 const reports=new OwnerReports(db,{cashierReports:true});
 const from="2026-08-22",to="2026-10-21";
 const q={from,to,q:'',page:1,pageSize:25,filter:'all',kind:'all'};
 const range='?from='+from+'&to='+to;
 const status=await reports.status();
 const cases={};
 cases['overview'+range]=await reports.overview(from,to);
 cases['reports/series'+range]=await reports.series(from,to,'day');
 cases['reports/top-medicines'+range]={...status,items:await reports.topMedicines(from,to,'revenue',10)};
 cases['reports/cashiers'+range]={...status,items:await reports.cashiers(from,to)};
 for(const name of ['sales','purchases','returns']){
   const list=await reports[name](q);
   cases[name+range]=list;
   const id=list.items[0].id;
   cases[name+'/'+id]=await reports[name.slice(0,-1)](id);
 }
 cases['suppliers']={items:await reports.suppliers()};
 cases['inventory/products']={...status,...await reports.products(q)};
 const pid=cases['inventory/products'].items[0].productId;
 cases['inventory/products/'+pid]=await reports.product(pid);
 cases['inventory/batches?filter=in_stock']={...status,...await reports.batches({...q,filter:'in_stock'})};
 cases['inventory/movements'+range]=await reports.movements(q);
 cases['quarantine?filter=all']=await reports.quarantine(q);
 cases['sync']=await reports.sync();
 if(process.env.OWNER_FILTER_CASES==='1'){
   const extra={};
   for(const grain of ['week','month'])
     extra['reports/series'+range+'&granularity='+grain]=await reports.series(from,to,grain);
   extra['reports/top-medicines'+range+'&by=quantity&limit=15']={...status,items:await reports.topMedicines(from,to,'quantity',15)};
   for(const filter of ['low','disabled','out','expired_only','in_stock'])
     extra['inventory/products?filter='+filter]={...status,...await reports.products({...q,filter})};
   for(const filter of ['expired','expiring'])
     extra['inventory/batches?filter='+filter]={...status,...await reports.batches({...q,filter})};
   for(const kind of ['opening','purchase','adjustment','sale','return_release'])
     extra['inventory/movements'+range+'&kind='+kind]=await reports.movements({...q,kind});
   extra['inventory/movements'+range+'&productId='+encodeURIComponent(pid)]=await reports.movements({...q,productId:pid});
   extra['quarantine?filter=held']=await reports.quarantine({...q,filter:'held'});
   for(const name of ['purchases','returns','sales']){
     extra[name+range+'&page=2&pageSize=11']=await reports[name]({...q,page:2,pageSize:11});
     extra[name+range+'&q=%25_']=await reports[name]({...q,q:'%_'});
   }
   await (await import('node:fs/promises')).writeFile(process.env.OWNER_FILTER_OUTPUT, JSON.stringify(extra),{mode:0o600});
 }
 console.log(JSON.stringify(cases));
}finally{await db.end()}

