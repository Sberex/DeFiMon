import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address } from 'viem';
import type { ChainClient } from '../server/rpc';
import { createPendleRegistry, identifyPendleContract } from '../server/pendle-registry';
import { discoverPendleAssets } from '../server/pendle-registry-discovery';
import { pendleLpFactories } from '../server/pendle-lp-factories';
const a=(n:number)=>`0x${n.toString(16).padStart(40,'0')}` as Address,pt=a(902),yt=a(903),sy=a(904),account=a(905),lp=a(901),expiry=1800000000n;
const dirs:string[]=[];
afterEach(async()=>{await Promise.all(dirs.splice(0).map(d=>rm(d,{recursive:true,force:true})));});
async function store(){const dir=await mkdtemp(join(tmpdir(),'pendle-contracts-'));dirs.push(dir);return createPendleRegistry({path:join(dir,'registry.json'),token:()=>undefined});}
function client(validFactory=true){
 return {readContract:async({address,functionName,blockNumber}:any)=>{
  expect(blockNumber).toBe(123n);
  switch(functionName){
   case 'readTokens':if(address===lp)return [sy,pt,yt];throw Error();
   case 'factory':return pendleLpFactories.ethereum![0];
   case 'isValidMarket':return validFactory;
   case 'SY':return sy;case 'YT':if(address!==pt)throw Error();return yt;case 'PT':return pt;
   case 'expiry':return expiry;case 'getPT':return validFactory?pt:a(999);case 'getYT':return validFactory?yt:a(998);
   case 'symbol':return address===pt?'PT new':address===yt?'YT new':address===sy?'SY new':'ERC20';
   case 'decimals':return address===sy||address===lp?18:6;
   case 'assetInfo':return [0,account,6];case 'getTokensOut':return [account,a(906)];case 'yieldToken':return a(907);
   default:throw Error();
  }
 }} as unknown as ChainClient;
}
it('learns previously unknown PY/SY contracts and redemption routes from native factories with the API offline',async()=>{
 const registry=await store();expect(await discoverPendleAssets(client(),'ethereum',123n,[pt],registry)).toBe(true);
 const file=await registry.read();expect(file.pairs).toHaveLength(1);expect(file.markets).toHaveLength(0);
 expect(identifyPendleContract(file,1,pt)).toMatchObject({kind:'PT',syAddress:sy,ytAddress:yt,marketAddresses:[],redemptionAssets:[account,a(906)]});
 expect(identifyPendleContract(file,1,yt)?.kind).toBe('YT');expect(identifyPendleContract(file,1,sy)?.kind).toBe('SY');
 expect(file.pairs[0].yieldToken).toBe(a(907));expect(file.lastRefreshAttemptAt).toBeNull();
});
it('learns a native LP market without assuming LP precision or classifying a fake factory market',async()=>{
 const registry=await store();expect(await discoverPendleAssets(client(),'ethereum',123n,[lp,pt,yt],registry)).toBe(true);
 const file=await registry.read();expect(file.markets).toHaveLength(1);expect(file.pairs).toHaveLength(1);expect(file.markets[0]).toMatchObject({address:lp,lpDecimals:18,factory:pendleLpFactories.ethereum![0]});
 expect(identifyPendleContract(file,1,lp)).toMatchObject({kind:'LP',marketAddresses:[lp]});
 const rejected=await store();expect(await discoverPendleAssets(client(false),'base',123n,[lp],rejected)).toBe(false);expect((await rejected.read()).markets).toHaveLength(0);
});
it('does not identify a fake pair solely from its token symbol or mutual contract references',async()=>{
 const registry=await store();expect(await discoverPendleAssets(client(false),'arbitrum',123n,[pt],registry)).toBe(false);
 expect((await registry.read()).pairs).toHaveLength(0);
});
