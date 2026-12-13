import type { NetworkId } from '../src/types.js';
import { networks } from './networks.js';
import { pendleLpFactories } from './pendle-lp-factories.js';
import type { PendleMarket } from './pendle.js';
import { PENDLE_REGISTRY_REFRESH_MS, type PendleRegistry } from './pendle-registry.js';
/** Identity catalogs are durable. Metrics are intentionally fetched by held-market readers. */
export function createPersistentPendleCatalog(load:(network:NetworkId)=>Promise<PendleMarket[]>,store:PendleRegistry,markFallback:(markets:PendleMarket[])=>void=()=>{},now=Date.now){
 let refreshing:Promise<void>|undefined;
 function refresh(){
  if(refreshing)return refreshing;
  const pending=(async()=>{
   const file=await store.read();
   if(file.lastRefreshAttemptAt&&now()-Date.parse(file.lastRefreshAttemptAt)<PENDLE_REGISTRY_REFRESH_MS)return;
   if(!await store.beginRefresh())return;
   const chains=Object.keys(pendleLpFactories) as NetworkId[];let next=0,complete=true;
   await Promise.all(Array.from({length:2},async()=>{while(next<chains.length){const chain=chains[next++];try{await store.recordCatalog(chain,await load(chain));}catch{complete=false;}}}));
   if(complete)await store.finishRefresh();
  })();
  refreshing=pending;void pending.finally(()=>{if(refreshing===pending)refreshing=undefined;}).catch(()=>{});
  return pending;
 }
 // A chain added after the last 24-hour refresh has no stored catalog yet: load only that chain once
 // instead of waiting for the next full refresh window.
 const bootstrapping=new Map<NetworkId,Promise<void>>();
 function bootstrap(network:NetworkId){
  let pending=bootstrapping.get(network);
  if(!pending){pending=(async()=>{await store.recordCatalog(network,await load(network));})().catch(()=>{}).finally(()=>bootstrapping.delete(network));bootstrapping.set(network,pending);}
  return pending;
 }
 async function catalog(network:NetworkId):Promise<PendleMarket[]>{
  // Triggered by Wallet Overview before its protocol readers; also safe for standalone readers.
  const update=refresh().catch(()=>{});let file=await store.read();
  if(!file.catalogs.some(c=>c.chainId===networks[network].id)){await update;file=await store.read();}
  if(!file.catalogs.some(c=>c.chainId===networks[network].id)){await bootstrap(network);file=await store.read();}
  const stamp=file.catalogs.find(c=>c.chainId===networks[network].id),markets=file.markets.filter(m=>m.chainId===networks[network].id);
  if(!stamp&&!markets.length)throw Error('Pendle identity catalog is unavailable');
  const result:PendleMarket[]=structuredClone(markets);
  if(!stamp||now()-Date.parse(stamp.checkedAt)>=PENDLE_REGISTRY_REFRESH_MS||file.lastRefreshAttemptAt&&stamp.checkedAt<file.lastRefreshAttemptAt)markFallback(result);
  return result;
 }
 return {refresh,catalog};
}
