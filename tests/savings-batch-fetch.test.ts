import{expect,it,vi}from'vitest';
import{createSavingsBatchFetch}from'../scripts/savings-batch-fetch';
const endpoint='https://api.morpho.org/v0/blue/markets';
const body=(wallet:string)=>({headers:{'x-wallet':wallet}});
it('never shares successful account data between wallet requests',async()=>{
 let n=0;const raw=vi.fn(async()=>Response.json({data:{wallet:++n}}));const f=createSavingsBatchFetch(raw as typeof fetch,{intervalMs:0,wait:async()=>{}});
 expect(await(await f(endpoint,body('a'))).json()).toEqual({data:{wallet:1}});expect(await(await f(endpoint,body('b'))).json()).toEqual({data:{wallet:2}});expect(raw).toHaveBeenCalledTimes(2);
});
it('backs off on rate limits and preserves explicit caller cancellation',async()=>{
 let n=0,time=0;const wait=vi.fn(async(ms:number)=>{time+=ms;}),raw=vi.fn(async()=>++n===1?new Response(null,{status:429,headers:{'Retry-After':'2'}}):Response.json({data:{ok:true}}));const f=createSavingsBatchFetch(raw as typeof fetch,{intervalMs:0,wait,now:()=>time});
 expect((await f(endpoint,body('a'))).status).toBe(200);expect(raw).toHaveBeenCalledTimes(2);expect(wait).toHaveBeenCalledWith(2000);
 const controller=new AbortController();controller.abort();await expect(f(endpoint,{...body('b'),signal:controller.signal})).rejects.toThrow();expect(raw).toHaveBeenCalledTimes(2);
});
it('leaves unrelated services and their request options untouched',async()=>{
 const raw=vi.fn(async()=>Response.json({ok:true})),f=createSavingsBatchFetch(raw as typeof fetch,{intervalMs:0});const options={method:'GET',signal:new AbortController().signal};await f('https://example.com/data',options);expect(raw).toHaveBeenCalledWith('https://example.com/data',options);
});

it('pauses requests for an extended retry window without leaving wallet lookups waiting for days',async()=>{
 const raw=vi.fn(async()=>new Response('quota',{status:429,headers:{'Retry-After':'604800'}})),wait=vi.fn(async()=>{});
 const batch=createSavingsBatchFetch(raw as typeof fetch,{now:()=>1000,wait});
 expect((await batch('https://api.morpho.org/v0/blue/markets')).status).toBe(429);
 expect((await batch('https://api.morpho.org/v0/blue/markets')).status).toBe(429);
 expect(raw).toHaveBeenCalledTimes(1);expect(wait).not.toHaveBeenCalled();
});
