import { expect, it, vi } from 'vitest';
import { createPriceOracleReader } from '../server/price-oracles';
import { parsePriceOracles, preferredPriceOracle, type PriceOracle } from '../server/price-oracle-config';
import type { ChainClient } from '../server/rpc';
import type { NetworkId } from '../src/types';
import { networks } from '../server/networks';
const token='0x1111111111111111111111111111111111111111', address='0x2222222222222222222222222222222222222222' as const;
const source:PriceOracle={network:'ethereum',kind:'chainlink',address,description:'USDe / USD',decimals:8,heartbeatSeconds:3600,baseAsset:'USDe',quoteAsset:'USD',label:'Chainlink USDe',catalogUrl:'https://reference-data-directory.vercel.app/feeds-mainnet.json',feedPath:'usde-usd',identityEvidence:['Exact verified asset']};
const now=1797060000000, timestamp=BigInt(now/1000);
function setup(sources:PriceOracle[]=[source],override:Record<string,unknown>={}) {
 const clientFor=vi.fn((network:NetworkId)=>({getChainId:async()=>networks[network].id,getBlock:async()=>({number:123n,timestamp}),readContract:async({functionName,address}:any)=>{
  if(address.toLowerCase()==='0xfdb631f5ee196f0ed6faa767959853a9f217697d')return [1n,0n,timestamp-7200n,timestamp-5n,1n];
  if(functionName==='description')return 'USDe / USD';
  if(functionName==='decimals')return 8;
  return [10n,99922000n,timestamp-60n,timestamp-60n,10n];
 },...override}) as unknown as ChainClient);
 const read=createPriceOracleReader({registry:{USDe:{category:'Stablecoin',addresses:{ethereum:token,base:token},priceOracles:sources}},clientFor,now:()=>now});
 return {read,clientFor};
}
it('selects Ethereum even for another chain, shares feed snapshots, and uses exact contract identity',async()=>{
 const {read,clientFor}=setup([source,{...source,network:'base'}]);
 const q=(await read.read('base',[token.toUpperCase(),token])) .get(token)!;
 expect(q).toMatchObject({priceUsd:.99922,source:{network:'ethereum',status:'ok',blockNumber:'123'}});
 expect(clientFor).toHaveBeenCalledTimes(1);expect(clientFor).toHaveBeenCalledWith('ethereum');
 expect((await read.read('base',['0x3333333333333333333333333333333333333333'])).size).toBe(0);
});
it('uses another chain only when no Ethereum oracle is configured; prefers standard direct USD feeds',async()=>{
 const {read,clientFor}=setup([{...source,network:'arbitrum'}]);
 expect((await read.read('base',[token])).get(token)?.priceUsd).toBe(.99922);
 expect(clientFor).toHaveBeenCalledWith('arbitrum');
 expect(preferredPriceOracle([{...source,feedPath:'usde-usd-svr'},source],'base')).toEqual(source);
});
it('keeps unavailable Ethereum quotes unknown without silently selecting a working non-Ethereum feed',async()=>{
 const {read,clientFor}=setup([source,{...source,network:'arbitrum'}],{readContract:async()=>{throw Error('secret URL');}});
 const q=(await read.read('base',[token])).get(token)!;
 expect(q).toMatchObject({priceUsd:null,source:{network:'ethereum',status:'unavailable'}});
 expect(clientFor.mock.calls.map(c=>c[0])).toEqual(['ethereum']);expect(JSON.stringify(q)).not.toContain('secret');
});
it('rejects stale, future, negative, incomplete, wrong-unit and wrong-description rounds',async()=>{
 for(const bad of [
  [10n,99922000n,timestamp-4000n,timestamp-4000n,10n], [10n,99922000n,timestamp+1n,timestamp+1n,10n],
  [10n,-1n,timestamp-60n,timestamp-60n,10n], [10n,99922000n,timestamp-60n,timestamp-60n,9n],
  [10n,99922000n,0n,0n,10n],
 ]){
  const {read}=setup([source],{readContract:async({functionName}:any)=>functionName==='decimals'?8:functionName==='description'?'USDe / USD':bad});
  expect((await read.read('base',[token])).get(token)?.priceUsd).toBeNull();
 }
 for(const [name,value] of [['decimals',18],['description','USDT / USD']] as const){
  const {read}=setup([source],{readContract:async({functionName}:any)=>functionName===name?value:functionName==='decimals'?8:functionName==='description'?'USDe / USD':[10n,99922000n,timestamp-60n,timestamp-60n,10n]});
  expect((await read.read('base',[token])).get(token)?.priceUsd).toBeNull();
 }
});
it('checks L2 sequencer grace and network identity',async()=>{
 for(const override of [{getChainId:async()=>999},{readContract:async()=>[1n,1n,timestamp-10n,timestamp-10n,1n]}]){
  const {read}=setup([{...source,network:'arbitrum'}],override);
  expect((await read.read('base',[token])).get(token)?.priceUsd).toBeNull();
 }
});
it('converts ratio feed prices with independently verified quote-feed units',async()=>{
 const quoteAddress='0x3333333333333333333333333333333333333333';
 const s={...source,description:'TOKEN / ETH',quoteAsset:'ETH' as const,quoteFeed:{address:quoteAddress as `0x${string}`,description:'ETH / USD',decimals:8,heartbeatSeconds:3600}};
 const {read}=setup([s],{readContract:async({functionName,address:a}:any)=>functionName==='description'?(a===quoteAddress?'ETH / USD':'TOKEN / ETH'):functionName==='decimals'?8:[1n,a===quoteAddress?200000000000n:120000000n,timestamp-60n,timestamp-60n,1n]});
 expect((await read.read('base',[token])).get(token)?.priceUsd).toBe(2400);
});
it('validates config metadata, duplicate feeds and USD conversion paths',()=>{
 expect(parsePriceOracles([source],'USDe')).toEqual([source]);
 for(const v of [[source,source],[{...source,network:'unknown'}],[{...source,quoteAsset:'ETH'}],[{...source,heartbeatSeconds:0}],[{...source,decimals:99}]])expect(()=>parsePriceOracles(v,'USDe')).toThrow('_priceOracles');
});
