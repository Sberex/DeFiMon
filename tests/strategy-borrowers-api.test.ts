import {it,expect,vi} from 'vitest';
import {createApp} from '../server/app';
import {createStrategyBorrowerService} from '../server/strategy-borrowers';
import type {DiscoveryMarket} from '../src/market-discovery';
it('accepts registered strategy markets only, rejects arbitrary snapshot/address payloads and returns asynchronous progress',async()=>{
 const service=createStrategyBorrowerService({index:()=>new Promise(()=>{})});
 const id=service.register({protocol:'Morpho',network:'ethereum',market:'0x'+'1'.repeat(64),supplyAsset:{address:'0x'+'2'.repeat(40)},borrowAsset:{address:'0x'+'3'.repeat(40)}} as DiscoveryMarket);
 const server=createApp(undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,service).listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const a=server.address() as any,base=`http://127.0.0.1:${a.port}/api/strategy-borrowers`;
 try{const post=(body:any)=>fetch(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const r=await post({marketId:id});expect(r.status).toBe(202);expect((await r.json()).status).toBe('loading');expect((await post({marketId:id,positions:[]})).status).toBe(400);expect((await post({marketId:id,offset:-1})).status).toBe(400);expect((await post({marketId:'a'.repeat(64)})).status).toBe(503);}finally{await new Promise<void>(r=>server.close(()=>r()))}
});
