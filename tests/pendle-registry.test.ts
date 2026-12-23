import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Address } from 'viem';
import type { PendleMarket } from '../server/pendle';
import { createPendleRegistry, emptyPendleRegistry, identifyPendleContract, mergePendleRegistries, parsePendleRegistry, pendleMarketIdentity, PENDLE_REGISTRY_REFRESH_MS } from '../server/pendle-registry';
import { createPersistentPendleCatalog } from '../server/pendle-registry-catalog';
const address=(n:number)=>`0x${n.toString(16).padStart(40,'0')}` as Address;
const at=Date.parse('2026-12-08T12:00:00.000Z');
function market(chainId=1,index=0):PendleMarket {
 const token=(id:number)=>({address:address(id+index*10),chainId,symbol:`token-${id}`,decimals:18,price:{usd:100},priceUpdatedAt:new Date(at).toISOString()});
 return {address:address(1+index*10),chainId,pt:token(2),yt:token(3),sy:token(4),accountingAsset:token(5),underlyingAsset:token(6),expiry:'2027-01-14T00:00:00.000Z',impliedApy:.1,underlyingApy:.2,liquidity:{usd:100000},dataUpdatedAt:new Date(at).toISOString()};
}
const dirs:string[]=[];
async function path(){const dir=await mkdtemp(join(tmpdir(),'pendle-registry-'));dirs.push(dir);return join(dir,'registry.json');}
afterEach(async()=>{await Promise.all(dirs.splice(0).map(d=>rm(d,{recursive:true,force:true})));});
it('projects only durable identities, preserves chain-qualified relationships and identifies all four token types',()=>{
 const raw=market(),identity=pendleMarketIdentity(raw),file=emptyPendleRegistry();file.markets=[identity];
 const encoded=JSON.stringify(file);
 for(const field of ['price','priceUpdatedAt','impliedApy','underlyingApy','liquidity','dataUpdatedAt','balance'])expect(encoded).not.toContain(`"${field}"`);
 for(const [kind,contract] of [['PT',raw.pt.address],['YT',raw.yt.address],['SY',raw.sy.address],['LP',raw.address]])expect(identifyPendleContract(file,1,contract)).toMatchObject({kind,chainId:1,ptAddress:kind==='SY'?null:raw.pt.address,syAddress:raw.sy.address,marketAddresses:[raw.address],expiry:kind==='SY'?null:raw.expiry});
 expect(identifyPendleContract(file,8453,raw.pt.address)).toBeUndefined();
 expect(identity.redemptionAssets).toBeUndefined(); // Accounting currency is not a redemption route.
 expect(raw.accountingAsset.price).toBeDefined();
});
it('rejects volatile registry fields, wrong-chain token references and conflicting immutable pairs',()=>{
 const f=emptyPendleRegistry();f.markets=[pendleMarketIdentity(market())];
 expect(()=>parsePendleRegistry({...f,prices:[]})).toThrow();
 expect(()=>parsePendleRegistry({...f,markets:[{...f.markets[0],tvlUsd:100}]})).toThrow();
 const wrong=structuredClone(f);wrong.markets[0].pt.chainId=8453;expect(()=>parsePendleRegistry(wrong)).toThrow();
 const conflict=structuredClone(f);conflict.markets[0].sy.address=address(777);expect(()=>mergePendleRegistries(f,conflict)).toThrow('Conflicting');
 const other=emptyPendleRegistry();other.markets=[pendleMarketIdentity(market(8453))];
 expect(mergePendleRegistries(f,other).markets).toHaveLength(2);
});
it('survives a process restart, retains expired/delisted markets and never adds unknown redemption routes',async()=>{
 const file=await path(),store=createPendleRegistry({path:file,token:()=>undefined,now:()=>at});
 const m=market();m.expiry='2025-01-01T00:00:00.000Z';await store.recordCatalog('ethereum',[m]);
 await store.recordCatalog('ethereum',[]);
 const restarted=createPendleRegistry({path:file,token:()=>undefined});
 expect((await restarted.read()).markets).toHaveLength(1);
 expect((await restarted.read()).markets[0].redemptionAssets).toBeUndefined();
 expect(parsePendleRegistry(JSON.parse(await readFile(file,'utf8')))).toEqual(await restarted.read());
});
it('serializes refresh requests and persists the 24-hour lease across restarts, even after failure',async()=>{
 const file=await path();let time=at;
 const store=createPendleRegistry({path:file,token:()=>undefined,now:()=>time});
 expect((await Promise.all(Array.from({length:5},()=>store.beginRefresh()))).filter(Boolean)).toHaveLength(1);
 const restarted=createPendleRegistry({path:file,token:()=>undefined,now:()=>time});expect(await restarted.beginRefresh()).toBe(false);
 time+=PENDLE_REGISTRY_REFRESH_MS-1;expect(await restarted.beginRefresh()).toBe(false);
 time++;expect(await restarted.beginRefresh()).toBe(true);
});
it('merges immediate discoveries while a daily refresh is running and keeps standalone pairs',async()=>{
 const file=await path(),store=createPendleRegistry({path:file,token:()=>undefined,now:()=>at}),m=pendleMarketIdentity(market());
 const {address:_,...pair}=pendleMarketIdentity(market(1,1));
 await Promise.all([store.recordCatalog('ethereum',[market()]),store.discover([], [{...pair,redemptionAssets:[address(55)],yieldToken:address(56)}])]);
 const f=await store.read();expect(f.markets).toHaveLength(1);expect(f.pairs).toHaveLength(1);
 expect(identifyPendleContract(f,1,pair.pt.address)).toMatchObject({kind:'PT',marketAddresses:[],redemptionAssets:[address(55)]});
 await store.discover([{...m,redemptionAssets:[address(88)]}]);await store.recordCatalog('ethereum',[market()]);
 expect((await store.read()).markets[0].redemptionAssets).toEqual([address(88)]);
});
it('retains corrupt files and does not silently replace their identities',async()=>{
 const file=await path();await writeFile(file,'broken');const store=createPendleRegistry({path:file,token:()=>undefined});
 await expect(store.beginRefresh()).rejects.toThrow();expect(await readFile(file,'utf8')).toBe('broken');
});
function github(initial=emptyPendleRegistry()){
 let data=initial,sha=1,conflict=false;
 const fetcher=vi.fn(async(_url:any,init:any={})=>{
  if(init.method!=='PUT')return Response.json({sha:String(sha),encoding:'base64',content:Buffer.from(JSON.stringify(data)).toString('base64')});
  const payload=JSON.parse(init.body);expect(payload.message).toContain('[skip ci]');
  if(conflict){conflict=false;sha++;const patch=emptyPendleRegistry();patch.markets=[pendleMarketIdentity(market(8453))];data=mergePendleRegistries(data,patch);return Response.json({}, {status:409});}
  if(payload.sha!==String(sha))return Response.json({}, {status:409});
  data=parsePendleRegistry(JSON.parse(Buffer.from(payload.content,'base64').toString()));sha++;return Response.json({});
 });
 return {fetcher,get:()=>data,conflict:()=>{conflict=true;}};
}
it('coordinates a daily refresh lease across two GitHub-backed instances and preserves concurrent discoveries',async()=>{
 const remote=github(),a=createPendleRegistry({path:await path(),token:()=> 'fake',fetcher:remote.fetcher,now:()=>at}),b=createPendleRegistry({path:await path(),token:()=> 'fake',fetcher:remote.fetcher,now:()=>at});
 expect((await Promise.all([a.beginRefresh(),b.beginRefresh()])).filter(Boolean)).toHaveLength(1);
 remote.conflict();await a.recordCatalog('ethereum',[market()]);
 expect(remote.get().markets).toHaveLength(2);
 expect(remote.get().lastRefreshAttemptAt).toBe(new Date(at).toISOString());
});
it('continues offline identity/balance discovery after restart without returning cached APYs or prices',async()=>{
 let time=at;const file=await path(),store=createPendleRegistry({path:file,token:()=>undefined,now:()=>time});
 await store.recordCatalog('ethereum',[market()]);time+=PENDLE_REGISTRY_REFRESH_MS+1;
 const load=vi.fn(async()=>{throw Error('API unavailable');}),fallback=vi.fn(),catalog=createPersistentPendleCatalog(load,store,fallback,()=>time);
 await catalog.refresh();const saved=await catalog.catalog('ethereum');
 expect(saved).toHaveLength(1);expect(saved[0].impliedApy).toBeUndefined();expect(saved[0].accountingAsset.price).toBeUndefined();expect(fallback).toHaveBeenCalled();
 const attempts=load.mock.calls.length;
 const restarted=createPersistentPendleCatalog(load,createPendleRegistry({path:file,token:()=>undefined,now:()=>time}),fallback,()=>time);
 expect(await restarted.catalog('ethereum')).toHaveLength(1);await restarted.refresh();expect(load).toHaveBeenCalledTimes(attempts);
});
it('refreshes all supported chains once for concurrent wallet requests and does not replace discovery failure with an empty success',async()=>{
 const store=createPendleRegistry({path:await path(),token:()=>undefined,now:()=>at}),loader=vi.fn(async(network:string)=>[market(({ethereum:1,plasma:9745,arbitrum:42161,base:8453,bsc:56,monad:143,hyperevm:999,robinhood:4663} as any)[network])]);
 const catalog=createPersistentPendleCatalog(loader,store,()=>{},()=>at);
 await Promise.all([catalog.catalog('ethereum'),catalog.catalog('base'),catalog.refresh()]);
 expect(loader).toHaveBeenCalledTimes(8);expect((await store.read()).lastRefreshCompletedAt).toBe(new Date(at).toISOString());
 await catalog.refresh();expect(loader).toHaveBeenCalledTimes(8);
 const empty=createPersistentPendleCatalog(async()=>{throw Error();},createPendleRegistry({path:await path(),token:()=>undefined,now:()=>at}),()=>{},()=>at);
 await expect(empty.catalog('ethereum')).rejects.toThrow('unavailable');
});
it('loads a newly supported chain once when the daily refresh already ran without it',async()=>{
 const store=createPendleRegistry({path:await path(),token:()=>undefined,now:()=>at});
 await store.beginRefresh();await store.recordCatalog('ethereum',[market(1)]);await store.finishRefresh();
 const loader=vi.fn(async(network:string)=>{expect(network).toBe('hyperevm');return [market(999)];});
 const catalog=createPersistentPendleCatalog(loader,store,()=>{},()=>at);
 const [first,second]=await Promise.all([catalog.catalog('hyperevm'),catalog.catalog('hyperevm')]);
 expect(first).toHaveLength(1);expect(second).toHaveLength(1);expect(first[0].chainId).toBe(999);expect(loader).toHaveBeenCalledTimes(1);
 expect(await catalog.catalog('hyperevm')).toHaveLength(1);expect(loader).toHaveBeenCalledTimes(1);
 expect(await catalog.catalog('ethereum')).toHaveLength(1);
});
it('reads current wallet balances and oracle prices from registry identities while API APYs remain unavailable',async()=>{
 const { readPendle }=await import('../server/pendle');
 const file=await path(),store=createPendleRegistry({path:file,token:()=>undefined,now:()=>at});await store.recordCatalog('ethereum',[market()]);
 const catalog=async()=> (await store.read()).markets;
 let amount=2n*10n**18n;
 const client={getBlock:async()=>({timestamp:BigInt(at/1000)}),multicall:async({contracts}:any)=>contracts.map(()=>({status:'success',result:amount})),readContract:async({functionName}:any)=>{
  switch(functionName){case 'readTokens':return [address(4),address(2),address(3)];case 'expiry':return BigInt(Date.parse(market().expiry)/1000);case 'decimals':return 18;case 'assetInfo':return [0,address(5),18];case 'getPtToAssetRate':return 10n**18n;case 'getYtToAssetRate':return 0n;default:throw Error();}
 }};
 const prices=vi.fn(async()=>new Map([[address(5),1.02]]));
 const result=await readPendle(client as any,address(99),123n,'ethereum',catalog,async()=>null,prices);
 expect(result.tokens[0].balance).toBe(2);expect(result.tokens[0].valueUsd).toBeCloseTo(2.04);expect(result.tokens[0].pendle?.impliedApy).toBeNull();
 amount=3n*10n**18n;expect((await readPendle(client as any,address(99),124n,'ethereum',catalog,async()=>null,prices)).tokens[0].balance).toBe(3);
 expect(JSON.stringify(await store.read())).not.toContain('balance');
});

it('represents a shared SY without assigning one of its pairs maturity to SY itself',()=>{
 const f=emptyPendleRegistry(),a=pendleMarketIdentity(market()),b=pendleMarketIdentity(market(1,1));b.sy=structuredClone(a.sy);b.expiry='2028-01-14T00:00:00.000Z';f.markets=[a,b];
 const ref=identifyPendleContract(parsePendleRegistry(f),1,a.sy.address)!;
 expect(ref).toMatchObject({kind:'SY',expiry:null,ptAddress:null,ytAddress:null});expect(ref.underlyingAsset).toBeUndefined();expect(identifyPendleContract(parsePendleRegistry(f),1,a.pt.address)!.underlyingAsset).toEqual({chainId:1,address:a.underlyingAsset!.address,symbol:a.underlyingAsset!.symbol});const same=structuredClone(f);same.markets[1].underlyingAsset=structuredClone(a.underlyingAsset);expect(identifyPendleContract(parsePendleRegistry(same),1,a.sy.address)!.underlyingAsset?.address).toBe(a.underlyingAsset!.address);expect(ref.relatedPairs).toHaveLength(2);expect(ref.marketAddresses).toHaveLength(2);
 const invalid=structuredClone(f);invalid.markets[1].sy.decimals=6;expect(()=>parsePendleRegistry(invalid)).toThrow();
});

it('allows fresh expired-market metrics without treating the API expired-APY sentinel as live yield',async()=>{
 const {ensurePendleMarketMetrics}=await import('../server/pendle');
 const m=market();m.expiry='2025-01-01T00:00:00.000Z';const detail={...m,impliedApy:-1};
 const identity=pendleMarketIdentity(m);
 const result=await ensurePendleMarketMetrics(identity,'ethereum',at/1000,'wallet',async()=>detail);
 expect(result.dataUpdatedAt).toBe(detail.dataUpdatedAt);
});

it('replaces changed redemption routes by verification block without accumulating historical routes',()=>{
 const f=emptyPendleRegistry();f.markets=[{...pendleMarketIdentity(market()),redemptionAssets:[address(88)],redemptionVerifiedBlock:'100'}];
 const updated=structuredClone(f);updated.markets[0].redemptionAssets=[address(99)];updated.markets[0].redemptionVerifiedBlock='101';
 for(const merged of [mergePendleRegistries(f,updated),mergePendleRegistries(updated,f)])expect(merged.markets[0]).toMatchObject({redemptionAssets:[address(99)],redemptionVerifiedBlock:'101'});
 updated.markets[0].redemptionAssets=[];expect(mergePendleRegistries(f,updated).markets[0].redemptionAssets).toEqual([]);
});

it('retries a locally retained discovery on a later mutation even when no new asset is added',async()=>{
 const remote=github();let offline=true;
 const fetcher=(async(url:any,init:any)=>init?.method==='PUT'&&offline?Response.json({}, {status:503}):remote.fetcher(url,init)) as typeof fetch;
 const store=createPendleRegistry({path:await path(),token:()=> 'fake',fetcher,now:()=>at});
 await store.recordCatalog('ethereum',[market()]);expect(remote.get().markets).toHaveLength(0);expect((await store.read()).markets).toHaveLength(1);
 offline=false;await store.discover([]);expect(remote.get().markets).toHaveLength(1);
});

it('keeps a verified bridged PT distinct from its canonical pair and preserves bridge identities across refreshes', async () => {
 const { registryBridgedPtReferences, registryTokenReferences } = await import('../server/pendle-registry');
 const file=emptyPendleRegistry(),canonical=pendleMarketIdentity(market(42161));file.markets=[canonical];
 const bridge={address:address(999),chainId:56,symbol:'PT bridged',decimals:18,kind:'PT' as const,canonicalChainId:42161,canonicalAddress:canonical.pt.address,bridge:{kind:'layerzero-oft' as const,localEndpointId:30102,canonicalEndpointId:30110,canonicalAdapter:address(888),verifiedLocalBlock:'200',verifiedCanonicalBlock:'300'}};
 file.bridgedTokens=[bridge];
 const parsed=parsePendleRegistry(file),refs=registryBridgedPtReferences(parsed,56);
 expect(refs.get(address(999))).toMatchObject({token:bridge,canonicalPair:{chainId:42161,expiry:canonical.expiry}});
 expect(registryTokenReferences(parsed,56).has(address(999))).toBe(false); // No invented local SY/YT or redemption.
 expect(registryBridgedPtReferences(parsed,1).size).toBe(0);
 const merged=mergePendleRegistries(parsed,emptyPendleRegistry());
 expect(mergePendleRegistries(merged,parsed).bridgedTokens).toEqual([bridge]);
 const saved=await path();await writeFile(saved,JSON.stringify(parsed));
 const store=createPendleRegistry({path:saved,token:()=>undefined});await store.recordCatalog('arbitrum',[market(42161)]);
 expect((await createPendleRegistry({path:saved,token:()=>undefined}).read()).bridgedTokens).toEqual([bridge]);
 const conflict=structuredClone(parsed);conflict.bridgedTokens![0].bridge.canonicalAdapter=address(777);
 expect(()=>mergePendleRegistries(parsed,conflict)).toThrow('Conflicting Pendle bridge');
});
it('rejects duplicate, unresolved, wrong-unit and nonidentity bridged Pendle records',()=>{
 const file=emptyPendleRegistry(),canonical=pendleMarketIdentity(market(42161));file.markets=[canonical];
 const bridge={address:address(999),chainId:56,symbol:'PT bridged',decimals:18,kind:'PT' as const,canonicalChainId:42161,canonicalAddress:canonical.pt.address,bridge:{kind:'layerzero-oft' as const,localEndpointId:30102,canonicalEndpointId:30110,canonicalAdapter:address(888),verifiedLocalBlock:'200',verifiedCanonicalBlock:'300'}};
 for(const invalid of [
  [bridge,bridge], [{...bridge,canonicalAddress:address(777)}], [{...bridge,decimals:6}], [{...bridge,chainId:42161}],
  [{...bridge,price:1}], [{...bridge,bridge:{...bridge.bridge,balance:1}}], [{...bridge,bridge:{...bridge.bridge,verifiedLocalBlock:'0'}}],
  [{...bridge,bridge:{...bridge.bridge,canonicalEndpointId:30102}}],
 ])expect(()=>parsePendleRegistry({...file,bridgedTokens:invalid})).toThrow('Invalid Pendle');
});
