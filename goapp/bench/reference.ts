// Run via tsx in apps/api on an empty disposable reference_test database.
import {createPool} from './src/db/pool';
import {buildFixture,ingestFixture} from './src/owner/fixture';
import {SyncService} from './src/sync/service';
import {createHash,randomBytes} from 'node:crypto';
const connectionString=process.env.DATABASE_URL!;
if(new URL(connectionString).pathname!=='/reference_test') throw Error('reference_test only');
const pool=createPool(connectionString);
try {
 if(!(await pool.query("select 1 from store_sales limit 1")).rowCount){
 const fx=buildFixture({products:40,days:60,salesPerDay:12,endDate:'2026-10-21',seed:11});
 await ingestFixture(new SyncService(pool),fx.rows);
 }
 const cookie=process.env.FIXTURE_COOKIE!;
 await pool.query("WITH a AS (INSERT INTO owner_accounts(id,email,display_name,mfa_enabled,mfa_totp_secret) VALUES(gen_random_uuid(),'fixture@example.test','Fixture',true,$1) ON CONFLICT(email) DO UPDATE SET display_name=excluded.display_name RETURNING id) INSERT INTO owner_sessions(id_hash,account_id,expires_at) SELECT $2,id,now()+interval '1 hour' FROM a",[randomBytes(48),createHash('sha256').update(cookie).digest()]);
 await pool.query('ANALYZE');
 console.log((await pool.query('SELECT pg_database_size(current_database()) bytes,count(*) sales,sum(total_paisa) gross FROM store_sales')).rows);
}finally{await pool.end()}


