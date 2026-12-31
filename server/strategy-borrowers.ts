import {readLidoLend} from './adapters/lido-lend.js';
import { rateNetworkNames } from '../src/networks.js';
import { savingsGroup } from './savings-rates.js';
import { identifyPendleContract, pendleRegistry } from './pendle-registry.js';
import { pendleChainIds } from '../src/pendle-safety.js';
import { configuredTokenRegistry } from './token-registry.js';
import { createHash, randomUUID } from 'node:crypto';
import { formatUnits, type Address } from 'viem';
import type { DiscoveryMarket } from '../src/market-discovery.js';
import type { BorrowerIndex, BorrowerCandidate, StrategyBorrower, StrategyBorrowerPage, StrategyBorrowerLoading } from '../src/strategy-borrowers.js';
import { borrowerProtocolId } from '../src/strategy-borrowers.js';
import type { IntrinsicRate, Portfolio, Position } from '../src/types.js';
import { networkNames, portfolioNetwork } from '../src/networks.js';
import { annualizedNplApr, positionMonthlyInterest } from '../src/monthly-interest.js';
import { hasCookbookEligibleHealth, qualifiesForCookbookApr } from '../src/cookbook.js';
import { isBroken } from '../src/risk-assessment.js';
import { makeClient } from './rpc.js';
import { readMorpho } from './adapters/morpho.js';
import { readFluid } from './adapters/fluid.js';
import { readAave } from './adapters/aave.js';
import { aaveV4Deployment } from './deployments/aave-v4.js';
import { readAaveV4 } from './adapters/aave-v4.js';
import { readCompound } from './adapters/compound.js';
import { readEuler } from './adapters/euler.js';
import { readLista } from './adapters/lista.js';
import { readCurveLlamalend } from './adapters/curve-llamalend.js';
import { aavePoolNamed } from './deployments/aave-pools.js';
import { ctokenLender } from './deployments/ctoken-lenders.js';
import { readCTokenLender } from './adapters/ctokens.js';
import { applyIntrinsicRates } from './intrinsic-rates.js';
import { applyPtCollateralRates } from './pendle-collateral.js';
import { applyLidoRates } from './lido-rates.js';
import { applySlisBnbRates } from './slisbnb-rates.js';
import { applyMerklApr } from '../src/merkl-rates.js';
import { readMerklRewards, unavailableMerkl } from './merkl.js';
import { merklList, withMerkl } from './merkl-list.js';
import { privateWalletsFromEnv, type CookbookStore } from './cookbook-store.js';
import type { WalletHistoryStore } from './wallet-history-store.js';
import { indexStrategyBorrowers } from './strategy-borrower-index.js';
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
/** A server-verified search quote may be shared with cards for five minutes. */
export function strategyIntrinsicQuotes(m:DiscoveryMarket,now=Date.now()):ReadonlyMap<string,IntrinsicRate>{
 const group=savingsGroup(m.network,m.supplyAsset.address),quote=m.supplyAsset.intrinsicRate;
 if(!group||!quote||quote.apr===null||!Number.isFinite(quote.apr)||!quote.verifiedAt)return new Map();
 const age=now-Date.parse(quote.verifiedAt);
 if(!Number.isFinite(age)||age<0||age>300000)return new Map();
 const sources=configuredTokenRegistry[group]?.intrinsicOracles??[];
 if(!sources.some(source=>same(source.address,quote.source.oracle)&&rateNetworkNames[source.network]===quote.source.chain))return new Map();
 return new Map([[group,quote]]);
}
export async function analyseStrategyBorrower(m:DiscoveryMarket,candidate:BorrowerCandidate,index:BorrowerIndex,signal:AbortSignal):Promise<Portfolio>{
 const client=makeClient(m.network,process.env[`${m.network.toUpperCase()}_ARCHIVE_RPC_URL`],signal,{retryCount:2}),account=candidate.account as Address,block=index.block,id=borrowerProtocolId(m.protocol,m.network);if(!id)throw Error('Unknown protocol');
 let protocol;
 if(id==='morpho'||id==='spark'&&/^0x[\da-f]{64}$/i.test(m.market))protocol=await readMorpho(client,account,block,undefined,m.network);
 else if(id==='lido-lend')protocol=await readLidoLend(client,account,block,m.network);
 else if(id==='lista')protocol=await readLista(client,account,block,m.network);
 else if(id==='fluid')protocol=await readFluid(client,account,block,m.network);
 else if(id==='euler')protocol=await readEuler(client,account,block,m.network);
 else if(id==='compound')protocol=await readCompound(client,account,block,m.network);
 else if(id==='curve-llamalend')protocol=await readCurveLlamalend(client,account,block,m.network);
 else if(id==='aave-v4')protocol=await readAaveV4(client,account,block,aaveV4Deployment(m.network));
 else if(ctokenLender(id,m.network))protocol=await readCTokenLender(client,account,block,m.network,id);
 else {const copy=aavePoolNamed(m.network,m.protocol);protocol=await readAave(client,account,block,m.network,copy&&{label:copy.name,...copy});}
 const positions=protocol.positions.filter(p=>candidate.positionId?same(p.id,candidate.positionId):same(p.marketAddress??'',m.market)||same(p.id,m.market)||p.id.toLowerCase().endsWith(m.market.toLowerCase()));
 if(positions.length!==1||!positions[0].assets.some(a=>a.borrowed>0&&same(a.address,m.borrowAsset!.address))||!positions[0].assets.some(a=>a.supplied>0&&a.collateral&&same(a.address,m.supplyAsset.address)))throw Error('The ranked position could not be verified in the selected market.');
 // Net Merkl eligibility needs the complete Aave pool, or all v4 Spokes and tokenized deposits.
 // Retain that verified coverage until rewards are matched, then return only
 // the selected ranked position to the card and Cookbook.
 protocol=['aave-v4','aave-v3','aave-horizon'].includes(id)?{...protocol,id,name:m.protocol,chain:networkNames[m.network]}:{...protocol,id,name:m.protocol,chain:networkNames[m.network],balanceDiscoveryComplete:false,status:'partial' as const,positions};
 const intrinsic=await applyIntrinsicRates([protocol],m.network,undefined,undefined,strategyIntrinsicQuotes(m)),pt=await applyPtCollateralRates(intrinsic,client,m.network,block),lido=await applyLidoRates(pt,m.network),enriched=await applySlisBnbRates(lido,m.network);
 const snapshot:Portfolio={address:candidate.address,chain:networkNames[m.network],blockNumber:String(block),updatedAt:new Date().toISOString(),protocols:enriched,wallets:[]};
 const [rewards,list]=await Promise.all([readMerklRewards(candidate.address as Address).catch(()=>unavailableMerkl(candidate.address as Address)),merklList.lookup(m.network,client)]);
 const adjusted=applyMerklApr(withMerkl(snapshot,m.network,list),rewards).portfolio;
 // Registry identities let Pendle PT collateral inherit its underlying asset's Cookbook group.
 try{const file=await pendleRegistry.read(),chainId=pendleChainIds[m.network];adjusted.protocols=adjusted.protocols.map(p=>({...p,positions:p.positions.map(pos=>({...pos,assets:pos.assets.map(a=>{const ref=a.pendleReference??identifyPendleContract(file,chainId,a.address);return ref?{...a,pendleReference:ref}:a;})}))}));}catch{/* Ordinary protocol results remain available. */}
 if(['aave-v4','aave-v3','aave-horizon'].includes(id))adjusted.protocols=adjusted.protocols.map(p=>({...p,status:'partial' as const,balanceDiscoveryComplete:false,positions:p.positions.filter(row=>positions.some(selected=>same(selected.id,row.id)))}));
 return adjusted;
}
export function borrowerIndexFailure(error:unknown,stage:string){
 // Classify provider errors without returning URLs, credentials or raw payloads.
 const detail=error instanceof Error?String(error):'',reason=/wrong borrower network/i.test(detail)?'The configured RPC returned the wrong chain.':/429|rate.limit|too many requests/i.test(detail)?'The RPC request limit was reached. Retry shortly.':/timeout|timed out|abort/i.test(detail)?'The RPC request timed out. Retry shortly.':/archive|missing trie|pruned|historical state/i.test(detail)?'The RPC cannot read this snapshot block. Configure an archive-capable RPC for this chain.':/401|403|unauthoriz|forbidden/i.test(detail)?'The RPC refused access. Check the server RPC credentials.':'The RPC or contract read failed. Retry, or check this chain’s RPC connection.';
 return `A complete borrower ranking could not be verified (${stage}). ${reason} No partial ranking is presented as the largest positions.`;
}
interface Job { id:string; marketId:string; market:DiscoveryMarket; progress:string; expires:number; controller:AbortController; index?:BorrowerIndex; error?:string; pages:Map<number,{value?:StrategyBorrowerPage;error?:string}> }
export function createStrategyBorrowerService(options:{index?:typeof indexStrategyBorrowers;analyse?:typeof analyseStrategyBorrower;now?:()=>number;cookbook?:CookbookStore;history?:Pick<WalletHistoryStore,'recordSeen'>}={}){
 const index=options.index??indexStrategyBorrowers,analyse=options.analyse??analyseStrategyBorrower,now=options.now??Date.now,markets=new Map<string,{market:DiscoveryMarket;until:number}>(),jobs=new Map<string,Job>();
 function sweep(){for(const [key,j]of jobs)if(j.expires<now()){j.controller.abort();jobs.delete(key);}for(const[key,m]of markets)if(m.until<now())markets.delete(key);}
 function register(m:DiscoveryMarket){sweep();const key=createHash('sha256').update(JSON.stringify([m.network,m.protocol,m.market.toLowerCase(),m.route,m.supplyAsset.address,m.borrowAsset?.address,m.modelledMode?.id])).digest('hex');markets.set(key,{market:structuredClone(m),until:now()+1800000});if(markets.size>2000)markets.delete(markets.keys().next().value!);return key;}
 function poll(marketId:string,offset:number,jobId?:string):StrategyBorrowerLoading|StrategyBorrowerPage{
  sweep();const registered=markets.get(marketId);if(!registered)throw Error('This search snapshot expired. Search again before loading borrowers.');
  let job=jobId?jobs.get(jobId):undefined;if(jobId&&(!job||job.marketId!==marketId))throw Error('The borrower session expired. Search again.');
  if(!job){if(offset!==0)throw Error('Start loading from the first page.');if([...jobs.values()].filter(j=>!j.index&&!j.error).length>=2)throw Error('Borrower discovery is busy. Retry shortly.');
   if(jobs.size>=20)throw Error('Borrower sessions are busy. Retry after existing sessions expire.');
   job={id:randomUUID(),marketId,market:registered.market,progress:'Finding all active borrowers and ranking borrowed balances…',expires:now()+1800000,controller:new AbortController(),pages:new Map()};jobs.set(job.id,job);const current=job;
   const timeout=setTimeout(()=>current.controller.abort(),900000);timeout.unref();
   void index(current.market,s=>{current.progress=s;},current.controller.signal).then(result=>{const hidden=privateWalletsFromEnv();current.index={...result,candidates:result.candidates.filter(c=>!hidden.has(c.address.toLowerCase())&&!hidden.has(c.account.toLowerCase()))};}).catch(error=>{current.error=borrowerIndexFailure(error,current.progress);}).finally(()=>clearTimeout(timeout));
  }
  job.expires=now()+1800000;if(job.error)throw Error(job.error);
  if(!job.index)return{status:'loading',jobId:job.id,marketId,progress:job.progress};
  if(offset>job.index.candidates.length||offset!==0&&![...job.pages.values()].some(p=>p.value?.nextOffset===offset))throw Error('Load borrower pages in order.');
  if(!job.pages.has(offset)&&[...jobs.values()].flatMap(j=>[...j.pages.values()]).filter(p=>!p.value&&!p.error).length>=4)throw Error('Position analyses are busy. Retry shortly.');
  let page=job.pages.get(offset);
  if(!page){page={};job.pages.set(offset,page);const current=job,record=page;void(async()=>{
   const idx=current.index!,entries:StrategyBorrower[]=[],snapshots:Portfolio[]=[];
   for(const [i,c]of idx.candidates.slice(offset,offset+5).entries()){
    current.progress=`Analysing positions ${offset+1}–${Math.min(offset+5,idx.candidates.length)}: ${i+1} / ${Math.min(5,idx.candidates.length-offset)}`;
    const base={rank:offset+i+1,address:c.address,account:c.account,borrowedAmount:formatUnits(c.rawBorrowed,idx.decimals)};
    try{const snapshot=await analyse(current.market,c,idx,current.controller.signal),position=snapshot.protocols[0].positions[0];entries.push({...base,position,snapshot});snapshots.push(snapshot);}catch{entries.push({...base,error:'This ranked position could not be fully analysed. Its balances and APR have not been guessed.'});}
   }
   if(entries.length)void options.history?.recordSeen?.(entries.map(e=>e.address),'borrowers').catch(()=>console.warn('Could not save borrower addresses.'));
   let qualifying=0,synced=false,message:string|undefined;
   for(const p of snapshots){const protocol=p.protocols[0],position=protocol.positions[0],npl=positionMonthlyInterest(position).nplUsd,net=position.suppliedUsd!==null&&position.debtUsd!==null?position.suppliedUsd-position.debtUsd:null,apr=annualizedNplApr(npl,net);if(net!==null&&net>0&&apr!==null&&qualifiesForCookbookApr(apr,position,protocol.chain??networkNames[portfolioNetwork(p.chain)])&&hasCookbookEligibleHealth(position)&&!isBroken(protocol.id,position))qualifying++;}
   if(options.cookbook){try{const grouped=new Map<string,Portfolio>();for(const p of snapshots){const key=p.address.toLowerCase(),old=grouped.get(key);if(old)old.protocols[0].positions.push(...p.protocols[0].positions);else grouped.set(key,structuredClone(p));}for(const p of grouped.values())await options.cookbook.record(p,{positionOnly:true});const persistence=(await options.cookbook.read()).persistence;synced=persistence.synced&&persistence.mode==='github';message=persistence.message;}catch{message='Positions were analysed, but Cookbook persistence could not be confirmed. Existing saved positions were retained.';}}
   else message='Cookbook persistence is not configured on this server.';
   record.value={status:'ready',jobId:current.id,marketId,blockNumber:String(idx.block),checkedAt:idx.checkedAt,entries,nextOffset:offset+entries.length,hasMore:offset+entries.length<idx.candidates.length,total:idx.candidates.length,cookbook:{qualifying,synced,message}};
  })().catch(()=>{record.error='This borrower page could not be loaded. Retry this page.';});}
  if(page.error){job.pages.delete(offset);throw Error(page.error);}
  return page.value??{status:'loading',jobId:job.id,marketId,progress:job.progress};
 }
 return{register,poll};
}
