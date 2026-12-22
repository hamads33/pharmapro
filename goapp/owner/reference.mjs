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
 console.log(JSON.stringify(cases));
}finally{await db.end()}

