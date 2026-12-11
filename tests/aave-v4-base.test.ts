import {expect,it} from 'vitest';
import {aaveV4Deployment,AAVE_V4_SPOKES,AAVE_V4_TOKENIZATION_SPOKES} from '../server/deployments/aave-v4';
import {networks} from '../server/networks';
import {readAaveV4} from '../server/adapters/aave-v4';
import {readV4Markets} from '../server/market-v4';
import {expandTargets} from '../server/market-readers';
import type {ChainClient} from '../server/rpc';
const wallet='0x523b27014b865c4d8f3dac9c6e3b1bad13d22b87',block=68976895n;
it('registers the official Base lending and tokenization contracts independently of Ethereum',()=>{
 const d=aaveV4Deployment('base');expect(networks.base.protocolIds).toContain('aave-v4');
 expect(d.spokes).toEqual([{label:'MAG7',address:'0x17905Db0e4A3514467539956c084180616AE7B8D'}]);
 expect(d.tokenizations).toEqual([{label:'EQUITIES USDC',address:'0x7081CE7EB1282c53CF38EA9B622f6269cb8FeFDc'}]);
 expect(d.coverage).toContain('Base:');
 expect([...d.spokes,...d.tokenizations].some(a=>[...AAVE_V4_SPOKES,...AAVE_V4_TOKENIZATION_SPOKES].some(e=>String(e.address)===a.address))).toBe(false);
 expect(aaveV4Deployment('plasma').spokes).toEqual([]);
});
it('checks both Base contracts at one block without querying another chain’s deployment',async()=>{
 const calls:any[]=[];
 const client={readContract:async(q:any)=>{calls.push(q);if(['getReserveCount','balanceOf'].includes(q.functionName))return 0n;throw Error('Unexpected read');}} as unknown as ChainClient;
 const d=aaveV4Deployment('base'),r=await readAaveV4(client,wallet,block,d);
 expect(r).toMatchObject({status:'ok',positions:[],coverage:d.coverage});expect(calls).toHaveLength(2);
 expect(new Set(calls.map(c=>c.address))).toEqual(new Set([...d.spokes,...d.tokenizations].map(s=>s.address)));
 expect(calls.every(c=>c.blockNumber===block)).toBe(true);
});
it('market discovery searches the Base Spoke using the Base provider',async()=>{
 const calls:any[]=[];const client={readContract:async(q:any)=>{calls.push(q);if(q.functionName==='getReserveCount')return 0n;throw Error('Unexpected read');}} as unknown as ChainClient;
 const targets=expandTargets([{id:'base-spcx',network:'base',supplied:'0xb2000000000000000000007b9fcbd005511acbd5',borrowed:'0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'}],'base');
 expect(await readV4Markets(client,'base',block,targets,()=>{})).toEqual([]);
 expect(calls.map(c=>c.address)).toEqual(aaveV4Deployment('base').spokes.map(s=>s.address));expect(calls.every(c=>c.blockNumber===block)).toBe(true);
});
