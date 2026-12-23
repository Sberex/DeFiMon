/** Public ownership/transfer indexes are hints; native scaled debt totals prove completeness. */
import type{Address}from'viem';
import type{NetworkId}from'../src/types.js';
import type{ChainClient}from'../server/rpc.js';
const explorers:Partial<Record<NetworkId,string>>={ethereum:'https://eth.blockscout.com',arbitrum:'https://arbitrum.blockscout.com',base:'https://base.blockscout.com',monad:'https://monad.blockscout.com',robinhood:'https://robinhoodchain.blockscout.com',polygon:'https://polygon.blockscout.com',optimism:'https://optimism.blockscout.com'};
const pending=new Map<string,Promise<string[]>>();
export function savingsAaveUsers(network:NetworkId,_client:ChainClient,variable:Address,_stable:Address,block:bigint,signal:AbortSignal){
 const key=`${network}:${variable.toLowerCase()}:${block}`;
 if(!pending.has(key))pending.set(key,(async()=>{
  const base=explorers[network];if(!base)throw Error('No verified ownership index on this network');
  const users=new Set<string>();
  const add=(a:unknown)=>{if(typeof a!=='string'||!/^0x[\da-f]{40}$/i.test(a))throw Error('Invalid ownership address');if(!/^0x0{40}$/i.test(a))users.add(a.toLowerCase());};
  async function pages(kind:'holders'|'transfers'){
   const seen=new Set<string>();let params:Record<string,string>={};
   for(let i=0;i<1000;i++){
    if(signal.aborted)throw Error('Ownership indexing timed out');
    const url=new URL(`${base}/api/v2/tokens/${variable}/${kind}`);url.search=new URLSearchParams(params).toString();
    const response=await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),headers:{Accept:'application/json'}});if(!response.ok)throw Error('Ownership index unavailable');
    const page:any=await response.json();if(!Array.isArray(page.items))throw Error('Invalid ownership page');
    let oldest:bigint|undefined;
    for(const r of page.items){
     if(kind==='holders')add(r.address?.hash);
     else{if(!Number.isSafeInteger(r.block_number)||r.block_number<0)throw Error('Invalid indexed transfer');if(r.token?.address_hash&&r.token.address_hash.toLowerCase()!==variable.toLowerCase())throw Error('Wrong transfer token');add(r.from?.hash);add(r.to?.hash);const b=BigInt(r.block_number);oldest=oldest===undefined||b<oldest?b:oldest;}
    }
    // Include recent mints and repayments on either side of the pinned snapshot.
    if(kind==='transfers'&&oldest!==undefined&&oldest<(block>10000n?block-10000n:0n))return;
    if(page.next_page_params===null)return;
    const next=page.next_page_params;if(!next||typeof next!=='object'||Array.isArray(next)||i===999)throw Error('Incomplete ownership pagination');
    const signature=JSON.stringify(next);if(seen.has(signature))throw Error('Repeated ownership cursor');seen.add(signature);params=next;
   }
  }
  await pages('holders');try{await pages('transfers');}catch{/* Native reconciliation rejects any missing debt. */}
  console.log('Debt ownership hints',network,variable,users.size,'accounts');return[...users];
 })().catch(e=>{pending.delete(key);throw e;}));
 return pending.get(key)!;
}
