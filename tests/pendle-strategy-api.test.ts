import { afterEach, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import { pendlePtStrategyAssets } from '../src/pendle-strategy-assets';
import { strategyMarket } from './fixtures/strategies';
const address='0x1111111111111111111111111111111111111111';
const choices=pendlePtStrategyAssets({markets:[{chainId:1,pt:{address,symbol:'PT-LIVE'},expiry:'2031-01-01T00:00:00.000Z'},{chainId:8453,pt:{address,symbol:'PT-EXPIRED'},expiry:'2020-01-01T00:00:00.000Z'}],pairs:[]});
const active=choices.find(c=>c.network==='ethereum')!,expired=choices.find(c=>c.network==='base')!;
const servers:Server[]=[];
afterEach(async()=>{vi.restoreAllMocks();await Promise.all(servers.splice(0).map(s=>new Promise<void>(r=>s.close(()=>r()))));});
async function setup(assets=async()=>choices,choice=active){
 const load=vi.fn(async(query:any)=>({query,checkedAt:new Date().toISOString(),coverage:[],messages:[],markets:[strategyMarket({supplyAsset:{address,name:choice.symbol,category:'Other' as const,intrinsicApr:.1,pendlePt:{id:choice.id,chainId:choice.chainId,expiry:choice.expiry}},totalSupplyApr:.11,supplyApr:.01})]}));
 const server=createApp(undefined,undefined,undefined,undefined,undefined,undefined,load,undefined,undefined,undefined,assets).listen(0,'127.0.0.1');servers.push(server);await new Promise<void>(r=>server.once('listening',r));
 const bound=server.address();if(!bound||typeof bound==='string')throw Error();const base=`http://127.0.0.1:${bound.port}`;
 const post=(body:any,path='/api/leveraged-strategies')=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 return {load,base,post};
}
it('serves active registry choices and accepts exact PT Supply IDs while rejecting expired or borrowed PTs',async()=>{
 const {base,post,load}=await setup();
 const r=await fetch(base+'/api/leveraged-strategies/assets');expect(r.status).toBe(200);expect((await r.json()).assets.map((a:any)=>a.id)).toEqual([active.id]);
 const response=await post({supply:active.id,borrow:'USDC'});expect(response.status).toBe(200);expect((await response.json()).markets).toHaveLength(1);
 for(const query of [{supply:expired.id,borrow:'USDC'},{supply:address,borrow:'USDC'},{supply:null,borrow:active.id},{supply:active.id.replace(':1:',':56:'),borrow:'USDC'}])expect((await post(query)).status).toBe(400);
 expect((await post({supply:active.id,borrow:'USDC'},'/api/market-discovery')).status).toBe(400);expect(load).toHaveBeenCalledTimes(1);
});
it('filters a PT that expires while an Any-asset search response remains cached',async()=>{
 let time=Date.parse('2030-01-01T00:00:00.000Z');vi.spyOn(Date,'now').mockImplementation(()=>time);
 const choice={...active,expiry:new Date(time+10000).toISOString()},{post,load}=await setup(async()=>[choice],choice);
 const query={supply:null,borrow:'USDC'};
 expect((await(await post(query)).json()).markets).toHaveLength(1);time+=10001;
 expect((await(await post(query)).json()).markets).toEqual([]);expect(load).toHaveBeenCalledTimes(1);
 expect((await post({supply:choice.id,borrow:'USDC'})).status).toBe(400);
});
it('reports a registry outage for PT choices without blocking configured stablecoin searches',async()=>{
 const {base,post}=await setup(async()=>{throw Error('private credentials');});
 expect((await fetch(base+'/api/leveraged-strategies/assets')).status).toBe(503);
 const r=await post({supply:active.id,borrow:'USDC'});expect(r.status).toBe(503);expect(JSON.stringify(await r.json())).not.toContain('private credentials');
 expect((await post({supply:'USDC',borrow:null})).status).toBe(200);
});
