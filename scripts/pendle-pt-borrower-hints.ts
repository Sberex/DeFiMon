/** Historical account identities are only hints; current native debt-share totals establish completeness. */
import {readdir,readFile}from'node:fs/promises';
import type{NetworkId}from'../src/types.js';
import {portfolioNetwork}from'../src/networks.js';
const root='/tmp/defimon-all-savings-borrowers';
let pending:Promise<Map<string,Set<string>>>|undefined;
async function identities(){
 if(!pending)pending=(async()=>{const result=new Map<string,Set<string>>();
  let files:string[]=[];try{files=await readdir(root);}catch{}
  for(const name of files.filter(n=>/^0x[\da-f]{40}\.json$/i.test(n))){try{const p=JSON.parse(await readFile(`${root}/${name}`,'utf8'));for(const protocol of p.protocols??[])if(['morpho','spark'].includes(protocol.id))for(const position of protocol.positions??[]){const id=position.id.match(/0x[\da-f]{64}/i)?.[0];if(!id||!position.assets.some((a:any)=>a.borrowed>0))continue;const key=`${portfolioNetwork(protocol.chain??p.chain)}:${id.toLowerCase()}`,set=result.get(key)??new Set();set.add(p.address.toLowerCase());result.set(key,set);}}catch{}}
  return result;
 })();return pending;
}
export async function pendleMorphoBorrowerHints(network:NetworkId,market:string){return [...((await identities()).get(`${network}:${market.toLowerCase()}`)??[])];}
let universe:Promise<string[]>|undefined;
export function knownBorrowerUniverse(){
 if(!universe)universe=(async()=>{const owners=new Set<string>();
  for(const file of ['analysis/savings-borrower-scan.json','analysis/morpho-savings-borrower-scan.json'])try{const r=JSON.parse(await readFile(file,'utf8'));for(const route of r.routes??[])for(const b of route.ranking?.candidates??[])owners.add(b.address.toLowerCase());for(const w of r.wallets??[])owners.add(w.address.toLowerCase());}catch{}
  try{const h=JSON.parse(await readFile('analysis/wallet-history.json','utf8'));for(const w of h.wallets)owners.add(w.address.toLowerCase());}catch{}
  return [...owners].filter(a=>/^0x[\da-f]{40}$/.test(a)).sort();
 })();return universe;
}
