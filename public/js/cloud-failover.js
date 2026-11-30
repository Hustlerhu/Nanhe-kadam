/* Same-origin API first; up to five operator-configured read/write Worker origins, then public snapshot/offline bootstrap. */
(() => {
  'use strict';
  const cfg=window.NKPS_CONFIG||{};
  const origins=[...new Set([location.origin,...(cfg.apiOrigins||[])])].filter(Boolean).slice(0,5).map(v=>new URL(v,location.href).origin);
  const cacheKey='nkps.public.bootstrap.v1';
  let preferred=0;
  const jsonHeaders={'accept':'application/json'};
  function makeResponse(data,status=200,extra={}){return new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-nkps-fallback':'offline-demo',...extra}})}
  function bootstrapDemo(){return {offline:true,school:cfg.school||{name:'Nanhe Kadam Public School',location:'Bihar Sharif, Nalanda'},settings:[],notices:[],message:'Offline public preview. Enquiries require a live connection.'}}
  function cachePublic(data){try{if(data&&data.school)localStorage.setItem(cacheKey,JSON.stringify({at:Date.now(),data}))}catch{}}
  function readCache(){try{const value=JSON.parse(localStorage.getItem(cacheKey)||'null');return value?.data||null}catch{return null}}
  async function snapshotFallback(){
    const url=cfg.publicSnapshotUrl;if(!url)return null;
    try{const r=await fetch(url,{method:'GET',mode:'cors',credentials:'omit',cache:'no-cache',headers:{accept:'application/json'}});if(!r.ok)return null;const data=await r.json();if(!data||typeof data!=='object')return null;cachePublic(data);return data}catch{return null}
  }
  async function offlineResponse(path){
    if(path!=='/api/public/bootstrap')return null;
    const snapshot=await snapshotFallback();if(snapshot)return makeResponse(snapshot,200,{'x-nkps-fallback':'r2-snapshot'});
    return makeResponse(readCache()||bootstrapDemo());
  }
  function timeoutSignal(ms,external){const ctrl=new AbortController();const timer=setTimeout(()=>ctrl.abort(new DOMException('Request timed out','TimeoutError')),ms);if(external){if(external.aborted)ctrl.abort(external.reason);else external.addEventListener('abort',()=>ctrl.abort(external.reason),{once:true})}return{signal:ctrl.signal,clear:()=>clearTimeout(timer)}}
  async function request(path,options={}){
    const method=(options.method||'GET').toUpperCase();const isWrite=!['GET','HEAD','OPTIONS'].includes(method);const start=preferred;let lastError=null;
    for(let hop=0;hop<origins.length;hop++){
      const idx=(start+hop)%origins.length,origin=origins[idx],url=new URL(path,origin);
      const headers=new Headers(jsonHeaders);new Headers(options.headers||{}).forEach((v,k)=>headers.set(k,v));
      let body=options.body;if(body&&typeof body==='object'&&!(body instanceof FormData)&&!(body instanceof Blob)&&!(body instanceof ArrayBuffer)){body=JSON.stringify(body);if(!headers.has('content-type'))headers.set('content-type','application/json')}
      const timed=timeoutSignal(options.timeoutMs||9000,options.signal);
      try{
        const response=await fetch(url.href,{...options,method,headers,body,signal:timed.signal,credentials:origin===location.origin?'same-origin':'include',cache:options.cache||'no-store',redirect:'error'});timed.clear();
        if(response.ok){preferred=idx;if(path==='/api/public/bootstrap'&&method==='GET'){try{cachePublic(await response.clone().json())}catch{}}return response}
        // Client errors are authoritative. 5xx/429 can use a healthy configured backup Worker.
        if(response.status<500&&response.status!==429)return response;
        lastError=new Error(`Worker ${origin} returned ${response.status}`);
      }catch(error){timed.clear();lastError=error}
    }
    if(!isWrite){const fallback=await offlineResponse(path);if(fallback){window.dispatchEvent(new CustomEvent('nkps:offline',{detail:{path}}));return fallback}}
    window.dispatchEvent(new CustomEvent('nkps:api-error',{detail:{path,method}}));throw lastError||new Error('No configured Cloudflare Worker is reachable.');
  }
  window.addEventListener('online',()=>window.dispatchEvent(new Event('nkps:api-online')));
  window.NKPS_API=Object.freeze({request,origins:Object.freeze(origins),get preferredOrigin(){return origins[preferred]||origins[0]}});
})();