function legacyRoute(){
 if(location.hash.startsWith('#/set-password?')){location.replace('/set-password'+location.hash);return;}
 const match = location.hash.match(/^#\/(sales|reports|inventory|returns|purchases|sync|account)?(\?.*)?$/);
 if(match)location.replace('/'+(match[1]||'')+(match[2]||''));
}
legacyRoute();
addEventListener('hashchange',legacyRoute);
function notice(text){
 const box=document.getElementById('notice');
 box.hidden=!text;
 box.textContent=text;
}
addEventListener('offline',()=>notice('Offline. Displayed data may be outdated.'));
addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
document.addEventListener('htmx:sendError',()=>notice('Connection lost. Please retry.'));
document.addEventListener('htmx:responseError',e=>notice(e.detail.xhr.status===400?'Check your filters and date range.':'Could not load report. Refresh and try again.'));
document.addEventListener('htmx:afterSettle',()=>{
 notice('');
 document.title=document.querySelector('#report h1').textContent+' · PharmaPro';
 for(const link of document.querySelectorAll('header nav a')){
   if(link.pathname===location.pathname)link.setAttribute('aria-current','page');
   else link.removeAttribute('aria-current');
 }
 document.getElementById('main').focus();
});

function showBar(e){
 if(e.target.tagName==='METER'){
  if(e.type==='focusin'){const active=e.target.parentElement.querySelector('meter[tabindex="0"]');if(active)active.tabIndex=-1;e.target.tabIndex=0;}
  document.getElementById('reading').textContent=e.target.getAttribute('aria-label');
 }
}
document.addEventListener('focusin',showBar);
document.addEventListener('pointerover',showBar);
document.addEventListener('keydown',e=>{
 if(e.target.tagName!=='METER')return;
 if(e.key==='ArrowLeft')e.target.previousElementSibling?.focus();
 if(e.key==='ArrowRight')e.target.nextElementSibling?.focus();
});

