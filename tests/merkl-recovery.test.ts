import { expect,it,vi } from 'vitest';
import { readMerklBalances } from '../server/merkl';
const wallet='0x5929D94eb4C41D91955154465a58a531Ad4CF7b8',token='0x2222222222222222222222222222222222222222',at=Date.parse('2026-12-09T09:00:00.000Z');
const row=(chainId=1)=>({chain:{id:chainId},rewards:[{token:{chainId,address:token,symbol:'RWD',type:'TOKEN',decimals:6,verified:true,price:1,updatedAt:at/1000},amount:'10000000',claimed:'4000000',pending:'2000000'}]});
const options={now:()=>at,wait:async()=>{}};
it('recovers a transient summary connection failure without querying or inventing individual-chain balances',async()=>{
 let attempts=0;const fetcher=vi.fn(async()=>{if(++attempts===1)throw Error('private upstream');return Response.json([row()]);});
 const r=await readMerklBalances(wallet,fetcher,options);expect(fetcher).toHaveBeenCalledTimes(2);expect(r.status).toBe('ok');expect(r.networks[0]).toMatchObject({unclaimedUsd:6,pendingUsd:2});expect(JSON.stringify(r)).not.toContain('private upstream');
});
it('recovers readable chains independently when the combined summary fails and another chain remains unavailable',async()=>{
 const fetcher=vi.fn(async(url:any)=>{const id=new URL(url).searchParams.get('chainId');if(!id||id==='42161')return new Response('unavailable',{status:503});return Response.json(id==='1'||id==='9745'?[row(Number(id))]:[]);});
 const r=await readMerklBalances(wallet,fetcher,options);
 expect(r.status).toBe('partial');expect(r.networks[0]).toMatchObject({status:'ok',unclaimedUsd:6,pendingUsd:2});expect(r.networks[1]).toMatchObject({status:'ok',unclaimedUsd:6});expect(r.networks[2]).toMatchObject({status:'error',unclaimedUsd:null,pendingUsd:null});expect(r.networks[3]).toMatchObject({status:'ok',rewards:[],unclaimedUsd:0});
 expect(fetcher.mock.calls.filter(([url])=>!new URL(url).searchParams.has('chainId'))).toHaveLength(2);
});
it('requires the per-chain response to verify the requested scope rather than interpreting another network as empty',async()=>{
 const fetcher=vi.fn(async(url:any)=>new URL(url).searchParams.has('chainId')?Response.json([row()]):Response.json({malformed:true}));
 const r=await readMerklBalances(wallet,fetcher,options);expect(r.networks[0].status).toBe('ok');expect(r.networks.slice(1).every(n=>n.status==='error'&&n.unclaimedUsd===null)).toBe(true);
});
it('respects bounded Retry-After and does not fan out on an explicit rate limit or access denial',async()=>{
 const wait=vi.fn(async()=>{});let n=0;
 const temporary=vi.fn(async()=>++n===1?new Response('',{status:429,headers:{'Retry-After':'1'}}):Response.json([row()]));
 expect((await readMerklBalances(wallet,temporary,{...options,wait})).status).toBe('ok');expect(wait).toHaveBeenCalledWith(1000);
 for(const status of [429,401,403]){
  const denied=vi.fn(async()=>new Response('private',{status,headers:{'Retry-After':'60'}}));
  const r=await readMerklBalances(wallet,denied,options);expect(r.status).toBe('error');expect(denied).toHaveBeenCalledTimes(1);expect(r.networks.every(n=>n.unclaimedUsd===null)).toBe(true);
 }
});
it('bounds the overall recovery budget and never substitutes an old reward balance',async()=>{
 let time=at;const fetcher=vi.fn(async()=>{time+=100;throw Error('timeout');});
 const r=await readMerklBalances(wallet,fetcher,{now:()=>time,wait:async()=>{},budgetMs:250});
 expect(fetcher.mock.calls.length).toBeLessThanOrEqual(3);expect(r.status).toBe('error');expect(r.networks.every(n=>n.rewards.length===0&&n.unclaimedUsd===null)).toBe(true);
});
it('can recover all chains from scoped responses after a malformed aggregate response without retaining an error status',async()=>{
 const fetcher=vi.fn(async(url:any)=>new URL(url).searchParams.has('chainId')?Response.json([]):Response.json({broken:true}));
 const r=await readMerklBalances(wallet,fetcher,options);expect(r.status).toBe('ok');expect(r.message).toBeUndefined();expect(r.networks.every(n=>n.status==='ok'&&n.unclaimedUsd===0)).toBe(true);
});
