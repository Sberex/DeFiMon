/** Batch-local pacing; account responses are never shared between wallets. */
export function createSavingsBatchFetch(fetcher:typeof fetch,options:{blockMorpho?:boolean;intervalMs?:number;wait?:(ms:number)=>Promise<void>;now?:()=>number}={}):typeof fetch & {stats:{requests:number;throttled:number;schemaHits:number;retryAfterSeconds:number}}{
 const wait=options.wait??(ms=>new Promise(r=>setTimeout(r,ms)));
 const now=options.now??Date.now,stats={requests:0,throttled:0,schemaHits:0,retryAfterSeconds:0};
 let interval=options.intervalMs??200,nextStart=0,gate=Promise.resolve();
 const schemaErrors=new Map<string,{expires:number;response:Response}>();
 async function slot(){const job=gate.then(async()=>{while(nextStart>now()){if(nextStart-now()>=60000)return false;await wait(nextStart-now());}nextStart=now()+interval;return true;});gate=job.then(()=>{},()=>{});return job;}
 const wrapped=(async(input:any,init?:RequestInit)=>{
  const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
  if(url.hostname!=='api.morpho.org')return fetcher(input,init);
  if(options.blockMorpho)return Response.json({errors:[{message:'Morpho public API quota is unavailable for this batch.'}]},{status:429,headers:{'Retry-After':'604800'}});
  let document:string|undefined;try{if(typeof init?.body==='string')document=JSON.parse(init.body).query;}catch{}
  const known=document?schemaErrors.get(document):undefined;if(known&&known.expires>Date.now()){stats.schemaHits++;return known.response.clone();}
  const controller=new AbortController(),caller=init?.signal;
  const cancel=()=>{if(caller?.reason?.name!=='TimeoutError')controller.abort(caller?.reason);};
  caller?.addEventListener('abort',cancel,{once:true});if(caller?.aborted)cancel();
  try{
   for(let attempt=0;;attempt++){
    if(!await slot())return Response.json({errors:[{message:'Morpho public API retry window is still active.'}]},{status:429,headers:{'Retry-After':String(Math.ceil((nextStart-now())/1000))}});controller.signal.throwIfAborted();
    // The adapter's 15s HTTP timeout starts after the batch queue, as for RPC slots.
    stats.requests++;
    const response=await fetcher(input,{...init,signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
    if(response.status===429){stats.throttled++;interval=Math.max(interval,500);const value=response.headers.get('retry-after'),seconds=Number(value),delay=value&&Number.isFinite(seconds)&&seconds>0?seconds*1000:30000;stats.retryAfterSeconds=delay/1000;nextStart=Math.max(nextStart,now()+delay);if(attempt<2&&delay<60000){void response.body?.cancel().catch(()=>{});continue;}}
    if(document&&(response.status===200||response.status===400))try{
     const body=await response.clone().json();
     if(body.data==null&&Array.isArray(body.errors)&&body.errors.length&&body.errors.every((e:any)=>typeof e.message==='string'&&/^(Cannot query field ["'][\w]+["'] on type |Unknown argument ["'][\w]+["'] on field )/.test(e.message))){
      if(schemaErrors.size>=1000)schemaErrors.delete(schemaErrors.keys().next().value!);
      schemaErrors.set(document,{expires:Date.now()+600000,response:response.clone()});
     }
    }catch{/* Preserve the original response for normal adapter validation. */}
    return response;
   }
  }finally{caller?.removeEventListener('abort',cancel);}
 })as typeof fetch;
 return Object.assign(wrapped,{stats});
}
