import { useEffect, useRef, useState, type ReactNode } from 'react';
import { apiUrl } from './api';
import { networkExplorers, networkNames } from './networks';
import type { DiscoveryMarket } from './market-discovery';
import type { StrategyBorrower, StrategyBorrowerPage } from './strategy-borrowers';
import { cookbookMinimumAprPercent, cookbookSavingsBtcMinimumAprPercent, cookbookSavingsEthMinimumAprPercent } from './app-config';
export type BorrowerPositionRenderer = (entry: StrategyBorrower, market: DiscoveryMarket) => ReactNode;
interface State {entries:StrategyBorrower[];busy:boolean;error:string;progress:string;offset:number;hasMore:boolean;jobId?:string;page?:StrategyBorrowerPage}
const initial=():State=>({entries:[],busy:false,error:'',progress:'',offset:0,hasMore:true});
export const borrowerKey=(m:DiscoveryMarket)=>m.borrowerMarketId??`${m.network}:${m.protocol}:${m.market}:${m.route??''}`;
export function useStrategyBorrowers(){
 const [states,setStates]=useState<Record<string,State>>({}),controllers=useRef(new Map<string,AbortController>()),current=useRef(states);current.current=states;
 useEffect(()=>()=>{for(const c of controllers.current.values())c.abort();},[]);
 const reset=()=>{for(const c of controllers.current.values())c.abort();controllers.current.clear();setStates({});current.current={};};
 async function load(m:DiscoveryMarket){
  const key=borrowerKey(m),old=current.current[key]??initial();if(old.busy||!old.hasMore||controllers.current.has(key))return;
  const controller=new AbortController();controllers.current.set(key,controller);
  const update=(patch:Partial<State>)=>{if(!controller.signal.aborted)setStates(s=>({...s,[key]:{...(s[key]??old),...patch}}));};
  update({busy:true,error:'',progress:'Finding borrowers…'});let jobId=old.jobId;
  try{
   if(!m.borrowerMarketId)throw Error('Search again to obtain a current borrower-discovery market snapshot.');
   const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(900000)]);
   while(!signal.aborted){
    const response:Response=await fetch(apiUrl('/api/strategy-borrowers'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({marketId:m.borrowerMarketId,offset:old.offset,...(jobId?{jobId}:{})}),signal});
    const data:any=await response.json().catch(()=>({}));if(!response.ok)throw Error(typeof data.error==='string'?data.error:'Borrower positions could not be loaded. Retry this page.');
    if(typeof data.jobId!=='string'||data.marketId!==m.borrowerMarketId)throw Error('The borrower session could not be verified.');jobId=data.jobId;
    if(response.status===202&&data.status==='loading'){update({jobId,progress:typeof data.progress==='string'?data.progress:'Analysing borrower positions…'});await new Promise<void>((resolve,reject)=>{const stop=()=>{clearTimeout(timer);reject(Error('Loading cancelled'));};const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},1500);signal.addEventListener('abort',stop,{once:true});});continue;}
    if(data.status!=='ready'||!Array.isArray(data.entries)||data.entries.length>5||!Number.isInteger(data.nextOffset)||data.nextOffset!==old.offset+data.entries.length||typeof data.hasMore!=='boolean')throw Error('The borrower page could not be verified.');
    update({entries:[...old.entries,...data.entries],offset:data.nextOffset,hasMore:data.hasMore,page:data,jobId,busy:false,progress:''});return;
   }
  }catch(error){if(!controller.signal.aborted)update({busy:false,error:error instanceof Error?error.message:'Borrower analysis is unavailable.',jobId:old.offset>0?jobId:undefined,progress:''});}
  finally{if(controllers.current.get(key)===controller)controllers.current.delete(key);}
 }
 return{states,load,reset};
}
export function BorrowerLoadButton({market,state,load}:{market:DiscoveryMarket;state?:State;load:()=>void}){
 return <div className="borrower-load"><button type="button" className="secondary" disabled={state?.busy||state?.hasMore===false} onClick={load}>{state?.busy?'Loading positions…':state?.hasMore===false?'All positions loaded':'Load 5 positions'}</button>{state?.busy&&<small role="status">{state.progress}</small>}{state?.error&&<p role="alert">{state.error}</p>}</div>;
}
export function BorrowerResults({market,state,renderPosition}:{market:DiscoveryMarket;state?:State;renderPosition?:BorrowerPositionRenderer}){
 if(!state?.page&&!state?.entries.length)return null;
 return <details className="strategy-borrower-results" open><summary>{state.entries.length} borrower positions loaded · largest borrowed amount first</summary>
  {state.page&&<><p>{state.page.total} active positions in the verified market index · balances at block {state.page.blockNumber} · {new Date(state.page.checkedAt).toLocaleString('en-GB',{timeZone:'Europe/Kyiv'})} Kyiv.</p><p>Latest batch: {state.page.cookbook.qualifying} position{state.page.cookbook.qualifying===1?'':'s'} above the Cookbook minimum APR ({cookbookMinimumAprPercent}%; {cookbookSavingsEthMinimumAprPercent}% Savings ETH / ETH; {cookbookSavingsBtcMinimumAprPercent}% Savings BTC / BTC) with Health Factor above 1. {state.page.cookbook.synced?'Cookbook JSON synced to GitHub.':state.page.cookbook.message??'Cookbook sync could not be confirmed.'}</p></>}
  {state.entries.map(entry=><article className="strategy-borrower" key={`${entry.rank}:${entry.account}:${entry.position?.id??''}`}><p><strong>#{entry.rank}</strong> · Wallet: <a href={`${networkExplorers[networkNames[market.network]]}/address/${entry.address}`} target="_blank" rel="noreferrer">{entry.address} ↗</a>{entry.account.toLowerCase()!==entry.address.toLowerCase()&&<> · Subaccount: {entry.account}</>}</p>{entry.snapshot&&<p>Analysed: {new Date(entry.snapshot.updatedAt).toLocaleString('en-GB',{timeZone:'Europe/Kyiv'})} Kyiv · Block {entry.snapshot.blockNumber}</p>}<p>Ranked borrowing: {entry.borrowedAmount} {market.borrowAsset?.name}</p>{entry.error?<p className="notice">{entry.error}</p>:entry.position&&renderPosition?renderPosition(entry,market):<p>Position details are unavailable.</p>}</article>)}
 </details>;
}
