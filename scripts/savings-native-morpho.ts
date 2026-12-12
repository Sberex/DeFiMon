/** Independent current-state verification when the public catalog has an enforced retry window. */
import{readFile,readdir,writeFile}from'node:fs/promises';
import{parseAbi,type Address,type Hex}from'viem';
import{networkOrder,networkNames,portfolioNetwork}from'../src/networks.js';
import type{NetworkId}from'../src/types.js';
import{networks}from'../server/networks.js';
import{getCombinedPortfolio,getPortfolio}from'../server/portfolio.js';
import type{MorphoDiscovery,MorphoToken}from'../server/morpho-discovery.js';
import{makeClient,type ChainClient}from'../server/rpc.js';
import{morphoCoreAbi}from'../server/abis/morpho.js';
import{walletPrices}from'../server/wallet-prices.js';
const ptMode=process.argv.includes('--pendle-pt');
const directory=ptMode?'/tmp/defimon-pendle-pt-borrowers':'/tmp/defimon-all-savings-borrowers';
const tokenAbi=parseAbi(['function symbol() view returns(string)','function decimals() view returns(uint8)','function price() view returns(uint256)']);
const validId=(s:unknown):s is Hex=>typeof s==='string'&&/^0x[\da-f]{64}$/i.test(s);
let registry:Promise<Map<NetworkId,Set<Hex>>>|undefined;
const metadata=new Map<string,Promise<MorphoToken>>();
async function json(path:string){return JSON.parse(await readFile(path,'utf8'));}
async function refs(){
 if(!registry)registry=(async()=>{
  const result=new Map(networkOrder.map(n=>[n,new Set<Hex>()]));
  const add=(network:NetworkId,id:unknown)=>{if(validId(id))result.get(network)!.add(id.toLowerCase()as Hex);};
  if(ptMode)try{const prior=await json('analysis/savings-native-morpho-registry.json');for(const [network,ids]of Object.entries(prior.networks)as[NetworkId,any][])for(const id of ids)add(network,id);}catch{}
  if(ptMode)try{const native=await json('analysis/pendle-pt-morpho-registry.json');for(const [network,row] of Object.entries(native.networks)as [NetworkId,any][])for(const id of row.ids)add(network,id);}catch{}
  const scan=await json(ptMode?'analysis/pendle-pt-borrower-scan.json':'analysis/savings-borrower-scan.json');for(const r of scan.routes)if(['Morpho','Spark'].includes(r.market.protocol))add(r.market.network,r.market.market);
  for(const path of ['analysis/morpho-ethereum-missing-collateral.json','analysis/morpho-non-ethereum-missing-collateral.json'])try{const d=await json(path);for(const a of d.assets)for(const m of a.markets)add(a.network??'ethereum',m.morphoMarketId);}catch{}
  const cookbook=await json('analysis/cookbook.json');for(const w of cookbook.wallets)for(const s of w.scopes)if(['morpho','spark'].includes(s.protocolId))for(const p of s.positions)add(portfolioNetwork(s.chain),p.position.id.match(/0x[\da-f]{64}/i)?.[0]);
  for(const name of await readdir(directory))if(/^0x[\da-f]{40}\.json$/i.test(name))try{const p=await json(`${directory}/${name}`);for(const protocol of p.protocols)if(['morpho','spark'].includes(protocol.id))for(const position of protocol.positions)add(portfolioNetwork(protocol.chain??p.chain),position.id.match(/0x[\da-f]{64}/i)?.[0]);}catch{}
  await writeFile(ptMode?'analysis/pendle-pt-wallet-morpho-registry.json':'analysis/savings-native-morpho-registry.json',JSON.stringify({schemaVersion:1,generatedAt:new Date().toISOString(),scope:'Known market identities from this scan, prior collateral findings, Cookbook and completed Wallet Overview snapshots. Not a complete or current Morpho catalog. Contains no cached balances, USD prices or rates.',networks:Object.fromEntries([...result].map(([n,ids])=>[n,[...ids].sort()]))},null,2)+'\n');
  console.log('Native Morpho reference counts',JSON.stringify(Object.fromEntries([...result].map(([n,ids])=>[n,ids.size]))));return result;
 })();return registry;
}
async function token(client:ChainClient,network:NetworkId,block:bigint,address:Address){
 const key=`${network}:${address.toLowerCase()}`;
 if(!metadata.has(key))metadata.set(key,(async()=>{const[symbol,decimals]=await Promise.all([client.readContract({address,abi:tokenAbi,functionName:'symbol',blockNumber:block}),client.readContract({address,abi:tokenAbi,functionName:'decimals',blockNumber:block})]);if(typeof symbol!=='string'||symbol.length>128||!Number.isInteger(decimals)||decimals>36)throw Error('Invalid token metadata');return{address,symbol,decimals,priceUsd:null};})().catch(e=>{metadata.delete(key);throw e;}));
 return metadata.get(key)!;
}
export async function savingsNativeMorphoDiscovery(client:ChainClient,wallet:Address,block:bigint,network:NetworkId,options:{ids?:Hex[];prices?:typeof walletPrices}={}):Promise<MorphoDiscovery>{
 const core=networks[network].morphoBlue;if(!core)throw Error('No supported Morpho core');
 const ids=options.ids??[...(await refs()).get(network)!],active:Hex[]=[],warnings=new Set<string>([`Public Morpho catalog unavailable. ${ids.length} known market references are checked directly at the current wallet block. Additional markets, vault deposits and owned/curated vaults have not been fully checked.`]);
 for(let start=0;start<ids.length;start+=100){
  const part=ids.slice(start,start+100);try{const rows=await client.multicall({contracts:part.map(id=>({address:core,abi:morphoCoreAbi,functionName:'position' as const,args:[id,wallet]as const})),blockNumber:block,allowFailure:true,batchSize:16384});if(rows.length!==part.length)throw Error('Incomplete native positions');rows.forEach((r,i)=>{if(r.status!=='success'){warnings.add('Some known market balances could not be verified.');return;}if(r.result.borrowShares>0n||r.result.supplyShares>0n||r.result.collateral>0n)active.push(part[i]);});}catch{warnings.add('Some known market balance batches could not be verified.');}
 }
 const markets:MorphoDiscovery['markets']=[];
 for(const id of active)try{
  const p=await client.readContract({address:core,abi:morphoCoreAbi,functionName:'idToMarketParams',args:[id],blockNumber:block});
  const loan=await token(client,network,block,p.loanToken),collateral=/^0x0{40}$/i.test(p.collateralToken)?null:await token(client,network,block,p.collateralToken);
  const prices=await (options.prices??walletPrices)(client,network,block,[loan,...collateral?[collateral]:[]].map(t=>({address:t.address,decimals:t.decimals})),globalThis.fetch);
  const loanPrice=prices.get(loan.address.toLowerCase())??null;let collateralPrice=collateral?prices.get(collateral.address.toLowerCase())??null:null;
  if(collateral&&collateralPrice===null&&loanPrice!==null)try{const price=await client.readContract({address:p.oracle,abi:tokenAbi,functionName:'price',blockNumber:block});const usd=Number(price)/1e36*10**(collateral.decimals-loan.decimals)*loanPrice;if(Number.isFinite(usd)&&usd>0)collateralPrice=usd;}catch{}
  markets.push({id,loan:{...loan,priceUsd:loanPrice},collateral:collateral?{...collateral,priceUsd:collateralPrice}:null});
 }catch{warnings.add('Some funded known markets could not be decoded or valued. Their balances remain unknown.');}
 return{markets,vaults:[],warnings:[...warnings],successfulFamilies:1,holdingsComplete:false,valuationSource:'USD marks use current independent wallet-price sources. When a collateral mark is absent, its native Morpho oracle ratio is multiplied by a verified loan-token USD mark. No stablecoin peg or historical cached price is assumed. Native oracle prices determine liquidation health.'};
}
const clients=new Map<NetworkId,ChainClient>();
export const loadSavingsBatchPortfolio=async(address:Address)=>{let native=false;try{const report=await json('analysis/savings-borrower-scan.json');native=Date.parse(report.apiQuota?.observedAt)+Number(report.apiQuota?.retryAfterSeconds)*1000>Date.now();}catch{}return getCombinedPortfolio(address,(wallet,network,extra)=>{if(!clients.has(network))clients.set(network,makeClient(network,undefined,undefined,{multicallBatchSize:16384}));const started=Date.now(),budget=Number(process.env.PT_WALLET_NETWORK_BUDGET_MS??180000);const client=ptMode?makeClient(network,undefined,AbortSignal.timeout(budget),{multicallBatchSize:16384,retryCount:1}):clients.get(network)!;const lookup=getPortfolio(wallet,network,extra,{client,...(native?{morphoDiscovery:savingsNativeMorphoDiscovery}:{})});const bounded=ptMode?new Promise<import('../src/types.js').Portfolio>((resolve,reject)=>{const timer=setTimeout(()=>{console.log('Wallet network incomplete',wallet,network,'lookup budget reached');reject(Error('Wallet network lookup budget reached'));},budget);lookup.then(resolve,reject).finally(()=>clearTimeout(timer)).catch(()=>{});}):lookup;return bounded.then(result=>{if(ptMode)console.log('Wallet network checked',wallet,network,Math.round((Date.now()-started)/1000)+'s');return result;});});};
