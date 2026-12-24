// Playwright CLI run-code. Requires a session logged in to BOTH local services.
// State is copied only into ephemeral contexts. This file never exports cookies.
async page => {
  const state=await page.context().storageState();
  const dates='?from=2026-08-22&to=2026-10-21';
  const out=[];
  for(let trial=1;trial<=3;trial++){
    for(const path of ['/','/reports','/sales']){
      for(const legacy of trial%2?[true,false]:[false,true]){
        const ctx=await page.context().browser().newContext({storageState:state,viewport:{width:1440,height:1024}});
        try {
          const p=await ctx.newPage();
          const cdp=await ctx.newCDPSession(p);
          await cdp.send('Network.enable');
          const requests=new Map();
          cdp.on('Network.responseReceived',({requestId,response})=>{
            if(response.url.startsWith('http:'))requests.set(requestId,{path:new URL(response.url).pathname,status:response.status,bytes:0})
          });
          cdp.on('Network.loadingFinished',({requestId,encodedDataLength})=>{
            if(requests.has(requestId))requests.get(requestId).bytes=encodedDataLength
          });
          await p.goto((legacy?'http://localhost:5174/#':'http://127.0.0.1:59135')+path+dates);
          const rows=path==='/'?61:path==='/sales'?25:76;
          await p.waitForFunction(n=>document.querySelectorAll('tbody tr').length===n,rows,{timeout:6500});
          const obs=await p.evaluate(async()=>{
            await document.fonts.ready;
            await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
            return {ready:Math.round(performance.now()),fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
              hasNet:document.body.innerText.includes('50,233.00')}
          });
          if(path!=='/sales'&&!obs.hasNet)throw Error('Net amount did not reconcile');
          const data=[...requests.values()];
          if(data.some(x=>x.status!==200&&x.path!=='/owner/v1/auth/support/grants'&&x.path!=='/favicon.ico'))throw Error('Unexpected status');
          out.push({trial,path,app:legacy?'legacy':'go',rows,readyMs:obs.ready,fcpMs:obs.fcp,
            transfer:data.reduce((n,r)=>n+r.bytes,0),assetBytes:data.filter(x=>x.path.startsWith('/assets/')).reduce((n,r)=>n+r.bytes,0),
            requests:data.length,disabledSupport:data.filter(x=>x.status===503).length});
        } finally {
          await ctx.close();
        }
      }
    }
  }
  return out;
}
