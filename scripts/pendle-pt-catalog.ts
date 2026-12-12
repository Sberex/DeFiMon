/** Native Morpho market discovery for the Pendle PT batch; no public API quota is consumed. */
import { readFile, writeFile, rename } from 'node:fs/promises';
import { encodeAbiParameters, keccak256, parseAbi, parseAbiItem, type Address } from 'viem';
import type { NetworkId } from '../src/types.js';
import type { DiscoveryMarket } from '../src/market-discovery.js';
import type { ChainClient } from '../server/rpc.js';
import { networks } from '../server/networks.js';
import { morphoCoreAbi } from '../server/abis/morpho.js';
import { borrowerLogs } from '../server/strategy-borrower-index.js';
const path='analysis/pendle-pt-morpho-registry.json';
const event=parseAbiItem('event CreateMarket(bytes32 indexed id,(address loanToken,address collateralToken,address oracle,address irm,uint256 lltv) marketParams)');
const tokenAbi=parseAbi(['function symbol() view returns(string)','function decimals() view returns(uint8)']);
let saveQueue=Promise.resolve();
const tokenCache=new Map<string,Promise<{symbol:string;decimals:number}>>();
function metadata(c:ChainClient,network:NetworkId,address:Address,blockNumber:bigint){const key=`${network}:${address.toLowerCase()}`;if(!tokenCache.has(key))tokenCache.set(key,Promise.all([c.readContract({address,abi:tokenAbi,functionName:'symbol',blockNumber}),c.readContract({address,abi:tokenAbi,functionName:'decimals',blockNumber})]).then(([symbol,decimals])=>{if(!symbol||symbol.length>128||!Number.isInteger(decimals)||decimals>36)throw Error('Invalid native market token metadata');return {symbol,decimals};}));return tokenCache.get(key)!;}
export async function readNativePtMorphoCatalog(client:ChainClient,network:NetworkId,block:bigint,assets:{group:string;addresses:Record<string,string|undefined>;expiry?:string}[],progress:(s:string)=>void,warn:(s:string)=>void=()=>{}):Promise<DiscoveryMarket[]>{
 const core=networks[network].morphoBlue;if(!core)throw Error('No Morpho core');
 const collateral=new Map(assets.flatMap(a=>a.addresses[network]?[[a.addresses[network]!.toLowerCase(),a]as const]:[]));if(!collateral.size)return [];
 const signal=AbortSignal.timeout(360000);
 let complete=true;
 const markets=new Map<string,{id:`0x${string}`;params:{loanToken:Address;collateralToken:Address;oracle:Address;irm:Address;lltv:bigint}}>();
 const identify=(id:`0x${string}`,p:any)=>{
  const encoded=encodeAbiParameters([{type:'tuple',components:[{name:'loanToken',type:'address'},{name:'collateralToken',type:'address'},{name:'oracle',type:'address'},{name:'irm',type:'address'},{name:'lltv',type:'uint256'}]}],[p]);
  if(keccak256(encoded).toLowerCase()!==id.toLowerCase()||markets.has(id.toLowerCase()))throw Error('Duplicate or inconsistent native market identity');
  markets.set(id.toLowerCase(),{id,params:p});
 };
 try{
  if(process.argv.includes('--known-morpho'))throw Error('Native log providers were unavailable in the previous catalog pass');
  const logs=await borrowerLogs(client,core,event,block,{},progress,signal);
  for(const log of logs){const {id,marketParams:p}=log.args;if(!id||!p)throw Error('Unverified CreateMarket event');identify(id,p);}
 }catch{
  complete=false;warn('Native CreateMarket history could not be completed. Current-state checks use known market identities from prior verified discoveries; additional PT markets may be missing.');
  const ids=new Set<string>();
  try{const prior=JSON.parse(await readFile('analysis/savings-native-morpho-registry.json','utf8'));for(const id of prior.networks[network]??[])ids.add(id);}catch{}
  try{const prior=JSON.parse(await readFile(path,'utf8'));for(const id of prior.networks[network]?.ids??[])ids.add(id);}catch{}
  for(const file of ['analysis/morpho-ethereum-missing-collateral.json','analysis/morpho-non-ethereum-missing-collateral.json'])try{const r=JSON.parse(await readFile(file,'utf8'));for(const a of r.assets)if((a.network??'ethereum')===network)for(const m of a.markets)if(m.morphoMarketId)ids.add(m.morphoMarketId);}catch{}
  for(const file of network==='ethereum'?['/tmp/morpho-savings-markets-probe.json','/tmp/morpho-fixed-discovery-ethereum.json']:network==='monad'?['/tmp/monad-morpho-markets.json']:[])try{const r=JSON.parse(await readFile(file,'utf8'));for(const m of r.markets?.items??r.data?.markets?.items??r.markets??[])if(m.marketId??m.id)ids.add(m.marketId??m.id);}catch{}
  const selected=[...ids].filter(id=>/^0x[\da-f]{64}$/i.test(id));
  progress(`Rechecking ${selected.length} known Morpho identities at the current catalog block`);
  for(let start=0;start<selected.length;start+=100){
   const part=selected.slice(start,start+100)as `0x${string}`[];
   const rows=await client.multicall({contracts:part.map(id=>({address:core,abi:morphoCoreAbi,functionName:'idToMarketParams' as const,args:[id]as const})),blockNumber:block,allowFailure:true,batchSize:16384});
   for(let i=0;i<rows.length;i++){const row=rows[i];if(row.status!=='success'){warn('Some known market identities could not be rechecked.');continue;}try{if(!markets.has(part[i].toLowerCase()))identify(part[i],row.result);}catch{warn('Some known market identities did not match the native core.');}}
  }
 }
 const header=await client.getBlock({blockNumber:block});
 const save=saveQueue.then(async()=>{let file:any;try{file=JSON.parse(await readFile(path,'utf8'));}catch{file={schemaVersion:1,scope:'All CreateMarket identities returned by complete native log scans. No balances, prices or APR values. Wallet verification uses current-state reads.',networks:{}};}
  file.networks[network]={core,blockNumber:String(block),blockHash:header.hash,checkedAt:new Date().toISOString(),complete,ids:[...markets.keys()].sort()};
  await writeFile(path+'.tmp',JSON.stringify(file,null,2)+'\n');await rename(path+'.tmp',path);
 });saveQueue=save.catch(()=>{});await save;
 const matched=[...markets.values()].filter(m=>collateral.has(m.params.collateralToken.toLowerCase())),routes:DiscoveryMarket[]=[];
 progress(`Verified ${markets.size} native Morpho identities; ${matched.length} registered PT collateral markets`);
 for(let start=0;start<matched.length;start+=12)await Promise.all(matched.slice(start,start+12).map(async m=>{try{
  const p=await client.readContract({address:core,abi:morphoCoreAbi,functionName:'idToMarketParams',args:[m.id],blockNumber:block});
  if(Object.entries(m.params).some(([key,value])=>String((p as any)[key]).toLowerCase()!==String(value).toLowerCase()))throw Error('Market params mismatch');
  const [loan,coll]=await Promise.all([metadata(client,network,p.loanToken,block),metadata(client,network,p.collateralToken,block)]);
  routes.push({targetId:'pendle-pt-batch',network,protocol:'Morpho',market:m.id,label:`${coll.symbol} / ${loan.symbol}`,block:String(block),supplyApr:0,borrowApr:null,totalSupplyApr:null,lltv:Number(p.lltv)/1e18,liquidityUsd:null,url:`https://app.morpho.org/${network}/market/${m.id}`,note:'Native CreateMarket identity and current market params verified. Balances and APR require current Wallet Overview analysis.',supplyAsset:{address:p.collateralToken,name:coll.symbol,category:'Other'},borrowAsset:{address:p.loanToken,name:loan.symbol,category:'Other'}});
 }catch{warn('Some native PT market token metadata could not be verified.');}}));
 return routes;
}
