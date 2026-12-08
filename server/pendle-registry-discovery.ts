import { parseAbi, zeroAddress, type Address } from 'viem';
import type { NetworkId } from '../src/types.js';
import type { ChainClient } from './rpc.js';
import { networks } from './networks.js';
import { pendleLpFactories, pendlePyFactories } from './pendle-lp-factories.js';
import { pendleRegistry, registryTokenReferences, type PendleRegistry, type PendlePairIdentity, type PendleMarketIdentity, type RegistryToken } from './pendle-registry.js';
const abi = parseAbi(['function SY() view returns(address)','function PT() view returns(address)','function YT() view returns(address)','function expiry() view returns(uint256)','function symbol() view returns(string)','function decimals() view returns(uint8)','function readTokens() view returns(address,address,address)','function factory() view returns(address)','function isValidMarket(address) view returns(bool)','function getPT(address,uint256) view returns(address)','function getYT(address,uint256) view returns(address)','function assetInfo() view returns(uint8,address,uint8)','function getTokensOut() view returns(address[])','function yieldToken() view returns(address)']);
const valid = (a:unknown):a is Address => typeof a==='string'&&/^0x[\da-f]{40}$/i.test(a)&&a!==zeroAddress;
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const rejected=new Map<string,number>();
/** Introspection is only a hint until canonical market/PY factories confirm the relationship. */
export async function discoverPendleAssets(client:ChainClient,network:NetworkId,block:bigint,candidates:string[],store:PendleRegistry=pendleRegistry):Promise<boolean>{
 if(!pendlePyFactories[network]?.length)return false;
 const file=await store.read(),known=registryTokenReferences(file,networks[network].id),markets:PendleMarketIdentity[]=[],pairs:PendlePairIdentity[]=[];
 const addresses=[...new Set(candidates.filter(valid).map(a=>a.toLowerCase() as Address))].filter(a=>{
  const ref=known.get(a);return ref ? ref.pair.redemptionAssets===undefined || ref.pair.redemptionVerifiedBlock===undefined : (rejected.get(`${network}:${a}`)??0)<Date.now();
 });
 const read=(address:Address,functionName:any,args:any[]=[])=>client.readContract({address,abi,functionName,args,blockNumber:block} as any) as Promise<any>;
 const meta=async(address:Address):Promise<RegistryToken>=>{
  if(address===zeroAddress)return {address,chainId:networks[network].id,symbol:networks[network].nativeSymbol,decimals:18};
  const [symbol,decimals]=await Promise.all([read(address,'symbol'),read(address,'decimals')]);
  if(typeof symbol!=='string'||!symbol||symbol.length>160||!Number.isInteger(decimals)||decimals<0||decimals>36)throw Error('Unknown Pendle token units');
  return {address:address.toLowerCase() as Address,chainId:networks[network].id,symbol,decimals};
 };
 let next=0;
 await Promise.all(Array.from({length:Math.min(3,addresses.length)},async()=>{while(next<addresses.length){
  const candidate=addresses[next++],ref=known.get(candidate);
  try{
   let pt:Address,yt:Address,sy:Address,market:Address|undefined,factory:Address|undefined;
   if(ref){({address:pt}=ref.pair.pt);({address:yt}=ref.pair.yt);({address:sy}=ref.pair.sy);
    if(ref.kind==='LP'){market=candidate;factory=await read(candidate,'factory');if(!valid(factory)||!pendleLpFactories[network]?.some(f=>same(f,factory!))||!await read(factory,'isValidMarket',[candidate]))throw Error('Unverified LP factory');const refs=await read(candidate,'readTokens');if(!same(refs[0],sy)||!same(refs[1],pt)||!same(refs[2],yt))throw Error('Invalid LP relationship');}
   }
   else {
    let tokens:Address[]|undefined;try{tokens=await read(candidate,'readTokens');}catch{/* Try a PY token next. */}
    if(tokens){
     factory=await read(candidate,'factory');if(!valid(factory)||!pendleLpFactories[network]?.some(f=>same(f,factory!))||!await read(factory,'isValidMarket',[candidate]))throw Error('Unverified Pendle market');
     [sy,pt,yt]=tokens;market=candidate;
    }else{
     sy=await read(candidate,'SY');try{yt=await read(candidate,'YT');pt=candidate;}catch{pt=await read(candidate,'PT');yt=candidate;}
    }
   }
   if(![pt,yt,sy].every(valid))throw Error('Invalid Pendle references');
   const [expiry,ytExpiry,ptSy,ytSy,ptYt,ytPt]=await Promise.all([read(pt,'expiry'),read(yt,'expiry'),read(pt,'SY'),read(yt,'SY'),read(pt,'YT'),read(yt,'PT')]);
   if(typeof expiry!=='bigint'||expiry<=0n||expiry>253402300799n||expiry!==ytExpiry||!same(ptSy,sy)||!same(ytSy,sy)||!same(ptYt,yt)||!same(ytPt,pt))throw Error('Invalid Pendle pair');
   let confirmed=false;
   for(const f of pendlePyFactories[network]??[])try{
    const [factoryPt,factoryYt]=await Promise.all([read(f as Address,'getPT',[sy,expiry]),read(f as Address,'getYT',[sy,expiry])]);
    if(same(factoryPt,pt)&&same(factoryYt,yt)){confirmed=true;break;}
   }catch{/* Another factory version may own this pair. */}
   if(!confirmed)throw Error('Unverified Pendle PY factory');
   const [ptMeta,ytMeta,syMeta,asset]=await Promise.all([meta(pt),meta(yt),meta(sy),read(sy,'assetInfo')]);
   const accounting=ref?.pair.accountingAsset??await meta(asset[1]);
   if(!same(accounting.address,asset[1])||accounting.decimals!==asset[2])throw Error('Invalid SY accounting asset');
   const identity:PendlePairIdentity={...(ref?.pair.underlyingAsset ? { underlyingAsset:ref.pair.underlyingAsset } : {}),chainId:networks[network].id,pt:{...ref?.pair.pt,...ptMeta},yt:{...ref?.pair.yt,...ytMeta},sy:{...ref?.pair.sy,...syMeta},accountingAsset:accounting,expiry:new Date(Number(expiry)*1000).toISOString()};
   // Accounting currency is not assumed to be a redeemable token.
   try{const outputs:Address[]=await read(sy,'getTokensOut');if(!Array.isArray(outputs)||outputs.length>64||outputs.some(a=>!valid(a)&&a!==zeroAddress))throw Error();identity.redemptionAssets=outputs;identity.redemptionVerifiedBlock=String(block);}catch{/* Unknown routes remain absent. */}
   try{const yieldToken=await read(sy,'yieldToken');if(valid(yieldToken))identity.yieldToken=yieldToken;}catch{/* Optional on some SY versions. */}
   if(market){const lp=await meta(market);markets.push({...identity,address:market,factory,lpSymbol:lp.symbol,lpDecimals:lp.decimals});}else {const related=file.markets.filter(m=>m.chainId===identity.chainId&&same(m.pt.address,identity.pt.address));if(related.length)markets.push(...related.map(m=>({...m,...identity})));else pairs.push(identity);}
  }catch{if(!ref){if(rejected.size>10000)rejected.delete(rejected.keys().next().value!);rejected.set(`${network}:${candidate}`,Date.now()+60000);}}
 }}));
 if(!markets.length&&!pairs.length)return false;
 const uniqueMarkets=new Map<string,PendleMarketIdentity>(),uniquePairs=new Map<string,PendlePairIdentity>();
 for(const market of markets){const key=market.address.toLowerCase();uniqueMarkets.set(key,{...uniqueMarkets.get(key),...market});}
 for(const pair of pairs){const key=pair.pt.address.toLowerCase();uniquePairs.set(key,{...uniquePairs.get(key),...pair});}
 return store.discover([...uniqueMarkets.values()],[...uniquePairs.values()]);
}
