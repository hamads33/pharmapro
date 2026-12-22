import {createPool} from './src/db/pool';
import {buildFixture,ingestFixture} from './src/owner/fixture';
import {SyncService} from './src/sync/service';
import {OwnerAuth} from './src/owner/auth';
import {karachiToday} from './src/owner/reports';
const dsn=process.env.DATABASE_URL!;
if(new URL(dsn).pathname!=='/mobile_test')throw Error('mobile_test only');
const pool=createPool(dsn);
try{
 const fx=buildFixture({products:20,days:4,salesPerDay:10,endDate:karachiToday(),seed:11});
 await ingestFixture(new SyncService(pool),fx.rows);
 const auth=new OwnerAuth(pool);
 const {token}=await auth.invite('owner@demo.pharmapro.test','Synthetic owner');
 await auth.usePasswordToken(token,'Shifa-Demo-2026!',null);
}finally{await pool.end()}
