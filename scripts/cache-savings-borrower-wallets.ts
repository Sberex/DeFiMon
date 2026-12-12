import{readBorrowerMerkl}from'./borrower-merkl.js';
/** Read-only portfolio prefetch alongside the resumable ranking batch. Writes temporary snapshots only. */
import'dotenv/config';
import{loadSavingsBatchPortfolio}from'./savings-native-morpho.js';
import{createSavingsBatchFetch}from'./savings-batch-fetch.js';
import{readFile,writeFile,rename,mkdir}from'node:fs/promises';
import{getAddress}from'viem';
import{EnvHttpProxyAgent,setGlobalDispatcher}from'undici';
import{aggregateBorrowers}from'./analyse-savings-borrowers.js';
import{readMerklRewards,unavailableMerkl}from'../server/merkl.js';
import{applyMerklApr}from'../src/merkl-rates.js';
if(process.env.HTTPS_PROXY||process.env.HTTP_PROXY)setGlobalDispatcher(new EnvHttpProxyAgent());
const ptMode=process.argv.includes('--pendle-pt'),reportPath=ptMode?'analysis/pendle-pt-borrower-scan.json':'analysis/savings-borrower-scan.json';
const priorReport=JSON.parse(await readFile(reportPath,'utf8'));
const quotaActive=Date.parse(priorReport.apiQuota?.observedAt)+Number(priorReport.apiQuota?.retryAfterSeconds)*1000>Date.now();
const paced=createSavingsBatchFetch(globalThis.fetch,{blockMorpho:quotaActive});globalThis.fetch=paced;
setInterval(()=>console.log('Morpho API pacing',JSON.stringify(paced.stats)),30000).unref();
const root=ptMode?'/tmp/defimon-pendle-pt-borrowers':'/tmp/defimon-all-savings-borrowers';await mkdir(root,{recursive:true});
const done=new Set<string>(),active=new Set<string>(),failed=new Map<string,number>(),retryAt=new Map<string,number>();
const limited=(p:any)=>p?.protocols?.some((x:any)=>x.id==='morpho'&&/limiting lookup requests|rate.limit|too many requests/i.test(x.message??''));
let finished=false;
async function worker(){while(!finished){
 let report:any;try{report=JSON.parse(await readFile(reportPath,'utf8'));}catch{await new Promise(r=>setTimeout(r,1000));continue;}
 const owners=new Set<string>([...(report.distinctWallets??[]),...report.routes.filter((r:any)=>r.status==='ranked'&&(!ptMode||/^0x[\da-f]{64}$/i.test(r.market.market))).flatMap((r:any)=>aggregateBorrowers([{market:r.market,ranking:r.ranking}]).slice(0,3).map(b=>b.address))]);
 const address=[...owners].find(a=>!done.has(a)&&!active.has(a)&&(failed.get(a)??0)<2&&(retryAt.get(a)??0)<=Date.now());
 if(!address){if(report.distinctWallets&&[...owners].every(a=>done.has(a)||(failed.get(a)??0)>=2)&&active.size===0){finished=true;break;}await new Promise(r=>setTimeout(r,1000));continue;}
 active.add(address);
 try{
  let cached:any;try{cached=JSON.parse(await readFile(`${root}/${address}.json`,'utf8'));}catch{}
  if(!cached||cached.address.toLowerCase()!==address||Date.parse(cached.updatedAt)<Date.parse(report.startedAt)||limited(cached)){
   console.log('Analysing',address);
   let rawCached:any;try{rawCached=JSON.parse(await readFile(`${root}/${address}.raw.json`,'utf8'));}catch{}
   const rawJob=rawCached&&rawCached.address?.toLowerCase()===address&&Date.parse(rawCached.updatedAt)>=Date.parse(report.startedAt)?Promise.resolve(rawCached):loadSavingsBatchPortfolio(getAddress(address)).then(async raw=>{await writeFile(`${root}/${address}.raw.json`,JSON.stringify(raw)+'\n');return raw;});
   const [raw,rewards]=await Promise.all([rawJob,(ptMode?readBorrowerMerkl:readMerklRewards)(getAddress(address)).catch(()=>unavailableMerkl(address))]);
   const applied=applyMerklApr(raw,rewards);cached={...applied.portfolio,batchRewardCoverage:{balanceStatus:rewards.status,aprStatus:rewards.aprStatus??'error',checkedAt:rewards.updatedAt,matches:applied.matches.length,unapplied:applied.unapplied.length}};
   await writeFile(`${root}/${address}.json.tmp`,JSON.stringify(cached)+'\n');await rename(`${root}/${address}.json.tmp`,`${root}/${address}.json`);
  }
  if(limited(cached)&&(failed.get(address)??0)<1){failed.set(address,1);retryAt.set(address,Date.now()+30000);console.log('Rate-limited wallet will be rechecked',address);}
  else{done.add(address);console.log('Cached',address,'completed',done.size);}
 }catch{failed.set(address,(failed.get(address)??0)+1);console.log('Wallet lookup retry required',address);}
 active.delete(address);
}}
const workers=Number(process.env.SAVINGS_PREFETCH_WORKERS??4);
if(!Number.isInteger(workers)||workers<1||workers>8)throw Error('SAVINGS_PREFETCH_WORKERS must be between 1 and 8');
await Promise.all(Array.from({length:workers},worker));console.log('Prefetch finished',done.size,'wallets');if(ptMode)process.exit(0);
