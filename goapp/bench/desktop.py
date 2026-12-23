"""Generate an additional test in a disposable legacy worktree. Original sources stay untouched."""
import pathlib,sys
root=pathlib.Path(sys.argv[1])
src=root/'apps/desktop/electron/main/review/cloud-sync.review.test.ts'
text=src.read_text()
original=text
if '--fixture-clock' in sys.argv:
 sales=root/'apps/desktop/electron/main/services/sales.test.ts'
 suite=sales.read_text()
 marker="    const before = await t.ok('getQuickPicks');"
 assert suite.count(marker)==1
 suite=suite.replace(marker,"    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(NOW));\n    try {\n"+marker)
 marker="    expect(after.recentSales).toHaveLength(1);"
 assert suite.count(marker)==1
 suite=suite.replace(marker,marker+"\n    } finally { clock.mockRestore(); }")
 sales.with_name('fixture-sales.test.ts').write_text("import { vi } from 'vitest';\n"+suite,encoding='utf8')
adapter="""
async function goAPI(dsn:string){
 const net=await import('node:net')
 const probe=net.createServer()
 await new Promise<void>(resolve=>probe.listen(0,'127.0.0.1',resolve))
 const addr='127.0.0.1:'+(probe.address() as AddressInfo).port
 await new Promise<void>(resolve=>probe.close(()=>resolve()))
 const url='http://'+addr
 const proc=spawn(process.env.GO_API!,[],{env:{...process.env,DATABASE_URL:dsn,ADDR:addr,PUBLIC_ORIGIN:url,NODE_ENV:'test',OWNER_SESSION_SECRET:randomUUID(),OWNER_MFA_KEY:randomUUID()},stdio:'inherit'})
 for(let n=0;n<150;n++){
   if(proc.exitCode!==null)throw Error('API exited')
   try{if((await fetch(url+'/health')).ok)break}catch{}
   await new Promise(resolve=>setTimeout(resolve,100))
 }
 return {url,close:async()=>{if(proc.exitCode===null&&!proc.killed)await new Promise(resolve=>{proc.once('exit',resolve);proc.kill()})},
 inject:async(req:{url:string})=>{const body=await (await fetch(url+req.url)).json();return {json:()=>body}}}
}
"""
start=text.index('  const app = await buildApp(')
end=text.index('  if (!existing)',start)
text=text[:start]+"""
  if(afterSyncEvent){
   await db.pool.query(\x60CREATE FUNCTION fail_at_40() RETURNS trigger AS $$ BEGIN IF NEW.seq=40 THEN RAISE EXCEPTION 'interrupted' USING ERRCODE='57P01'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
   CREATE TRIGGER stop_sync AFTER INSERT ON sync_events FOR EACH ROW EXECUTE FUNCTION fail_at_40()\x60)
  }else if(existing){await db.pool.query('DROP TRIGGER IF EXISTS stop_sync ON sync_events')}
  const app=await goAPI(db.url)
  const url=app.url
"""+text[end:]
start=text.index('      const app = await buildApp(')
end=text.index('      return {',start)
text=text[:start]+'      const app=await goAPI(url); const base=app.url;\n'+text[end:]
src.with_name('go-cloud.review.test.ts').write_text(text+adapter,encoding='utf8')

# Optional isolated SQLite wall-clock binding for 75-day tests. Only the test connection sees it.
if '--fixture-clock' in sys.argv:
 if '--legacy' in sys.argv:
  text=original
  adapter=''
 start=text.index('    async function longScenario()')
 before,after=text[:start],text[start:]
 after=after.replace('const { t } = desktop();',"""const { t } = desktop();
      let fixtureTime = '2026-10-21T05:00:00.000Z';
      t.db.function('strftime',(fmt,now)=>{
        if(fmt!=='%Y-%m-%dT%H:%M:%fZ'||now!=='now')throw Error('Unexpected SQLite clock expression')
        return fixtureTime
      });""",1).replace('t.setNow(new Date(day0 + d * 86_400_000).toISOString());','fixtureTime=new Date(day0+d*86_400_000).toISOString();t.setNow(fixtureTime);',1)
 src.with_name('legacy-clock.review.test.ts' if '--legacy' in sys.argv else 'go-clock.review.test.ts').write_text(before+after+adapter,encoding='utf8')
