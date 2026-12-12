/** Cross-file and ranking invariants for a completed PT batch. No network requests. */
import {readFile,writeFile}from'node:fs/promises';
import{execFileSync}from'node:child_process';
import{createHash}from'node:crypto';
import{parseCookbook,cookbookPositions,hasCookbookEligibleHealth}from'../src/cookbook.js';
import{parseWalletHistory}from'../src/wallet-history.js';
import{parseTestCases}from'../server/test-cases.js';
import{aggregateBorrowers,marketKey}from'./analyse-savings-borrowers.js';
const read=async(path:string)=>JSON.parse(await readFile(path,'utf8'));
const r=await read('analysis/pendle-pt-borrower-scan.json'),errors:string[]=[];
const check=(valid:boolean,message:string)=>{if(!valid)errors.push(message);};
const unique=(values:string[])=>new Set(values.map(v=>v.toLowerCase())).size===values.length;
check(unique(r.routes.map((x:any)=>x.id)),'Duplicate collateral/debt routes');
check(unique(r.markets.map((x:any)=>x.key)),'Duplicate physical markets');
check(unique(r.distinctWallets),'Duplicate selected owners');
const selected=new Set<string>();
for(const market of r.markets.filter((m:any)=>m.status==='ranked')){
 const routes=r.routes.filter((x:any)=>marketKey(x.market)===market.key);
 check(routes.every((x:any)=>x.status==='ranked'),'Incomplete route in a claimed complete market ranking');
 check(new Set(routes.map((x:any)=>x.ranking.block)).size===1,'Different snapshot blocks within a market ranking');
 check(unique(market.topBorrowers.map((x:any)=>x.address))&&market.topBorrowers.length<=3,'Duplicate or oversized market selection');
 if(routes.length===1){const expected=aggregateBorrowers([{market:routes[0].market,ranking:routes[0].ranking}]).slice(0,3).map(x=>x.address);check(JSON.stringify(expected)===JSON.stringify(market.topBorrowers.map((x:any)=>x.address)),'Top-three order differs from verified native debt');}
 market.topBorrowers.forEach((x:any)=>selected.add(x.address.toLowerCase()));
}
check(JSON.stringify([...selected].sort())===JSON.stringify([...r.distinctWallets].sort()),'Selected-wallet union does not equal market top threes');
for(const route of r.routes.filter((x:any)=>x.status==='ranked')){const a=r.assets.find((a:any)=>a.addresses[route.market.network]?.toLowerCase()===route.market.supplyAsset.address.toLowerCase());check(Boolean(a)&&Date.parse(a.expiry)>Date.parse(route.ranking.checkedAt),'Expired or unregistered PT in ranked market');check(r.ptMaturities.some((p:any)=>p.group===a?.group&&p.valid),'PT maturity not verified');}
const book=parseCookbook(await read('analysis/cookbook.json')),entries=cookbookPositions(book),cases=parseTestCases(await read('analysis/test-cases.json')),history=parseWalletHistory(await read('analysis/wallet-history.json'));
const key=(p:ReturnType<typeof cookbookPositions>[number])=>`${p.address.toLowerCase()}:${p.chain}:${p.protocolId}:${p.position.id.toLowerCase()}`;
check(unique(entries.map(key)),'Duplicate Cookbook position identities');
const current=new Set(r.wallets.filter((w:any)=>w.status==='analysed').map((w:any)=>w.address));
check(current.size===r.distinctWallets.length,'Selected wallet was not analysed');
for(const w of r.wallets){check(history.wallets.some(h=>h.address.toLowerCase()===w.address),'Analysed wallet missing from history');if(w.borrowingPositions>=3)check(cases.some(a=>a.toLowerCase()===w.address),'Eligible wallet missing from test cases');}
for(const p of entries.filter(p=>current.has(p.address.toLowerCase())&&p.verification==='verified'))check(p.apr>.14&&p.netValueUsd>0&&hasCookbookEligibleHealth(p.position),'Ineligible verified Cookbook position');
const baseline=r.baselineGitRevision??execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const original=JSON.parse(execFileSync('git',['show',`${baseline}:analysis/cookbook.json`],{encoding:'utf8',maxBuffer:64*1024*1024}));
const oldKeys=new Set(cookbookPositions(parseCookbook(original)).map(key));
const added=entries.filter(p=>current.has(p.address.toLowerCase())&&!oldKeys.has(key(p)));
check(added.length===r.summary.newCookbookPositions,'New Cookbook counter differs from persisted identity delta');
const oldHistory=parseWalletHistory(JSON.parse(execFileSync('git',['show',`${baseline}:analysis/wallet-history.json`],{encoding:'utf8',maxBuffer:64*1024*1024}))); 
for(const old of oldHistory.wallets){const next=history.wallets.find(w=>w.address.toLowerCase()===old.address.toLowerCase());check(Boolean(next),'Existing history wallet was removed');if(next){const {lastCheckedAt:oldCheckedAt,...a}=old,{lastCheckedAt:nextCheckedAt,...b}=next;check(JSON.stringify(a)===JSON.stringify(b),'Existing wallet prices or alert preferences changed');}}
const codeFiles=['scripts/analyse-savings-borrowers.ts','scripts/pendle-pt-catalog.ts','scripts/pendle-pt-borrower-hints.ts','scripts/borrower-merkl.ts','server/strategy-borrower-index.ts'];
const report={checkedAt:new Date().toISOString(),passed:errors.length===0,baselineGitRevision:baseline,errors,uniqueRoutes:r.routes.length,uniqueMarkets:r.markets.length,uniqueSelectedWallets:r.distinctWallets.length,analysedWallets:current.size,newCookbookPositions:added.length,allEligibleTestCasesPresent:!errors.some(e=>e.includes('test cases')),manualCollateralPricesAndAlertsPreserved:!errors.some(e=>e.includes('preferences')),codeSha256:Object.fromEntries(await Promise.all(codeFiles.map(async path=>[path,createHash('sha256').update(await readFile(path)).digest('hex')])))};
await writeFile('analysis/pendle-pt-borrower-scan-audit.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));if(errors.length)process.exitCode=1;
