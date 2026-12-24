// Measure the report request triggered by a custom date filter with an already loaded dashboard.
async page=>{
 const state=await page.context().storageState();
 const data=[];
 for(const legacy of [true,false]){
  const ctx=await page.context().browser().newContext({storageState:state,viewport:{width:1440,height:1024}});
  try{
   const p=await ctx.newPage();p.setDefaultTimeout(8000);
   await p.goto((legacy?'http://localhost:5174/#/':'http://127.0.0.1:59135/')+'?from=2026-08-22&to=2026-10-21');
   await p.waitForFunction(()=>document.querySelectorAll('tbody tr').length===61);
   for(let i=0;i<8;i++){
    const days=i%2===0?7:30;
    await p.locator('input[type=date]').first().fill(days===7?'2026-10-15':'2026-09-22');
    const control=p.getByRole('button',{name:legacy?'Apply':'Apply filters',exact:true});
    const start=await p.evaluate(()=>performance.now());
    const [response]=await Promise.all([
      p.waitForResponse(r=>new URL(r.url()).pathname===(legacy?'/owner/v1/overview':'/')&&r.request().method()==='GET'),
      control.click()
    ]);
    await p.waitForFunction(n=>document.querySelectorAll('tbody tr').length===n,days);
    const elapsed=await p.evaluate(async t=>{
     await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
     return Math.round(performance.now()-t);
    },start);
    if(!response.ok())throw Error('filter returned '+response.status());
    if(!legacy&&response.request().headers()['hx-request']!=='true')throw Error('full navigation');
    const sizes=await response.request().sizes();
    data.push({app:legacy?'legacy':'go',days,totalMs:elapsed,bodyBytes:sizes.responseBodySize,headerBytes:sizes.responseHeadersSize});
   }
  }finally{await ctx.close()}
 }
 return data;
}
