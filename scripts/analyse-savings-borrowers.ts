import{readBorrowerMerkl}from'./borrower-merkl.js';
import {pendleMorphoBorrowerHints,knownBorrowerUniverse} from './pendle-pt-borrower-hints.js';
/** Resumable batch using the same native readers, reward matching and accounting as Wallet Overview. */
import 'dotenv/config';
import {readNativePtMorphoCatalog} from './pendle-pt-catalog.js';
import {activePendlePtAssets,pendlePtStrategyAssets} from '../src/pendle-strategy-assets.js';
import {parseAbi} from 'viem';
import {loadSavingsBatchPortfolio} from './savings-native-morpho.js';
import {createSavingsBatchFetch} from './savings-batch-fetch.js';
import {savingsAaveUsers} from './savings-borrower-hints.js';
import {readFile,writeFile,mkdir,rename,open} from 'node:fs/promises';
import {unlinkSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {getAddress,formatUnits,type Address} from 'viem';
import {EnvHttpProxyAgent,setGlobalDispatcher} from 'undici';
import {networkOrder,networkNames} from '../src/networks.js';
import type {NetworkId,Portfolio} from '../src/types.js';
import type {DiscoveryMarket} from '../src/market-discovery.js';
import {networks,marketProtocolIds} from '../server/networks.js';
import {configuredTokenRegistry} from '../server/token-registry.js';
import {createEulerMarketReader} from '../server/market-euler.js';
import {marketReaders} from '../server/market-search.js';
import {createAaveMarketReader,type Target} from '../server/market-readers.js';
import {AAVE_HORIZON} from '../server/deployments/aave-horizon.js';
import {makeClient,type ChainClient} from '../server/rpc.js';
import {createMorphoQuery} from '../server/morpho-api.js';
import {savingsRateService} from '../server/savings-rates.js';
import {indexStrategyBorrowers} from '../server/strategy-borrower-index.js';
import {walletPrices} from '../server/wallet-prices.js';
import {getCombinedPortfolio} from '../server/portfolio.js';
import {readMerklRewards,unavailableMerkl} from '../server/merkl.js';
import {applyMerklApr} from '../src/merkl-rates.js';
import {parseCookbook,updateCookbook,cookbookPositions,COOKBOOK_MIN_APR} from '../src/cookbook.js';
import {parseTestCases} from '../server/test-cases.js';
import {qualifiesForTestCases,testCasesMinimumPositions} from '../src/app-config.js';
import {mergeWalletHistory,parseWalletHistory} from '../src/wallet-history.js';
import {borrowingPositionCount,walletPositionSummary} from './analyse-morpho-savings-borrowers.js';
const PT_MODE=process.argv.includes('--pendle-pt');
const REPORT=PT_MODE?'analysis/pendle-pt-borrower-scan.json':'analysis/savings-borrower-scan.json',CACHE=PT_MODE?'/tmp/defimon-pendle-pt-borrowers':'/tmp/defimon-all-savings-borrowers';
const stringify=(v:any)=>JSON.stringify(v,(_,x)=>typeof x==='bigint'?String(x):x,2)+'\n';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const json=async(p:string)=>JSON.parse(await readFile(p,'utf8'));
let fileQueue=Promise.resolve();
function save(p:string,v:any){const text=stringify(v);const job=fileQueue.then(async()=>{await writeFile(p+'.tmp',text);await rename(p+'.tmp',p);});fileQueue=job.catch(()=>{});return job;}
async function pool<T>(rows:T[],count:number,run:(r:T)=>Promise<void>){let i=0;await Promise.all(Array.from({length:Math.min(count,rows.length)},async()=>{while(i<rows.length)await run(rows[i++]);}));}
export const protocolFamily=(protocol:string,market:string)=>protocol==='Spark'&&/^0x[\da-f]{64}$/i.test(market)?'Morpho':protocol;
export const marketKey=(m:Pick<DiscoveryMarket,'network'|'protocol'|'market'>)=>`${m.network}:${protocolFamily(m.protocol,m.market)}:${m.market.toLowerCase()}`;
export const routeKey=(m:DiscoveryMarket)=>`${marketKey(m)}:${m.supplyAsset.address.toLowerCase()}:${m.borrowAsset?.address.toLowerCase()}:${m.route??''}`;
/** Repeated collateral routes must not multiply the same underlying debt. Sum distinct debt claims per owner. */
export function aggregateBorrowers(routes:{market:DiscoveryMarket;ranking:any;price?:number}[]){
 const tokens=new Set(routes.map(r=>r.market.borrowAsset!.address.toLowerCase()));
 const nativeFluid=routes.every(r=>r.market.protocol==='Fluid'),usdRanking=tokens.size>1&&!nativeFluid;
 if(usdRanking&&routes.some(r=>!(typeof r.price==='number'&&r.price>0)))throw Error('Multi-token ranking requires verified USD prices');
 const claims=new Map<string,{address:string;account:string;raw:bigint;amount:number;score:number}>();
 for(const r of routes)for(const c of r.ranking.candidates){
  const owner=c.address.toLowerCase(),account=c.account.toLowerCase();
  const reserve=nativeFluid?'fluid-native-debt':r.market.protocol==='Aave v4'?r.market.route?.split(':')[1]:r.market.borrowAsset!.address.toLowerCase();
  const key=`${owner}:${account}:${r.market.protocol==='Fluid'?(c.positionId??''):''}:${reserve}`;
  const raw=BigInt(c.rawBorrowed),amount=Number(formatUnits(raw,r.ranking.decimals)),score=usdRanking?amount*r.price!:amount;
  const old=claims.get(key);if(old&&old.raw!==raw)throw Error('Repeated debt differs at the pinned block');
  claims.set(key,{address:owner,account,raw,amount,score});
 }
 const owners=new Map<string,{address:string;score:number;claims:number;raw:bigint}>();
 for(const c of claims.values()){const old=owners.get(c.address)??{address:c.address,score:0,claims:0,raw:0n};old.score+=c.score;old.raw+=c.raw;old.claims++;owners.set(c.address,old);}
 return [...owners.values()].sort((a,b)=>(usdRanking?b.score-a.score:a.raw===b.raw?0:a.raw>b.raw?-1:1)||a.address.localeCompare(b.address)).map(({raw,...x},i)=>({...x,rawBorrowed:usdRanking?undefined:String(raw),rank:i+1,rankingUnit:nativeFluid?'Fluid native vault debt units':usdRanking?'USD':routes[0].market.borrowAsset!.address}));
}
export function renderSavingsScanReport(r:any){
 const s=r.summary;
 return `# Savings-collateral borrower scan

Started: ${r.startedAt}. Last checkpoint: ${r.finishedAt}. Wallet processing: ${s.analysedWallets===s.uniqueWallets?'finished':'in progress'}.

${r.selectionPolicy}

`+
 `- Configured Savings stablecoin groups with intrinsic sources: **${s.configuredSavingsGroups}**.
- Groups found in lending markets: **${s.groupsFoundInMarkets}**; fresh 30-day observations verified: **${s.verified30DayGroups}**. Missing observations remain unknown when calculating wallet income.
- Protocol/network catalogs: **${s.catalogs}** (${s.completeCatalogs} complete, ${s.partialCatalogs} partial, ${s.failedCatalogs} failed).
- Distinct physical lending markets: **${s.eligiblePhysicalMarkets}**. Verified complete pool rankings: **${s.rankedMarkets}**.
- Collateral/debt routes: **${r.routes.length}** (${s.rankedRoutes} ranked, ${s.failedRoutes} failed). No liquidity minimum was imposed.
- Distinct wallet addresses in verified borrower indexes: **${s.walletsDiscoveredInVerifiedIndexes}**. Top-three route selections: **${s.borrowerSelections}**. Distinct selected wallets after deduplication and any aggregate-pool additions: **${s.uniqueWallets}**.
- Wallets analysed across all supported chains: **${s.analysedWallets}**. Snapshots with incomplete protocol coverage: **${s.walletsWithIncompleteProtocolCoverage}**.
- Lending positions analysed: **${s.positionsAnalysed??0}**; verified borrowing positions: **${s.borrowingPositionsAnalysed??0}**.
- Positions above 14% APR with health factor >1 and positive net value: **${s.qualifyingPositions}**. Newly added Cookbook positions: **${s.newCookbookPositions}**. Existing qualifying snapshots are refreshed, rather than duplicated.
- New wallet-history entries: **${s.newHistoryWallets}**. All analysed wallets have their last-checked time updated; saved prices and alerts are preserved.
- Wallets with at least three verified borrowing positions: **${s.testCaseEligibleWallets}**; newly added to test cases: **${s.testCasesAdded}**.

`+
 `## Protocols

| Protocol | Physical markets | Complete pool rankings | Verified routes | Failed routes | Selected wallets | Wallets analysed |
|---|---:|---:|---:|---:|---:|---:|
`+
 Object.entries(r.byProtocol).map(([id,v]:[string,any])=>{const catalogs=r.catalogs.filter((c:any)=>c.protocol===id);const names:Record<string,string>={'aave-v3':'Aave v3','aave-v4':'Aave v4','aave-horizon':'Aave Horizon',morpho:'Morpho',spark:'Spark',fluid:'Fluid',euler:'Euler',compound:'Compound',lista:'Lista DAO','curve-llamalend':'Curve LlamaLend'};const rows=r.routes.filter((x:any)=>x.market.protocol===names[id]);return `| ${names[id]??id} | ${v.markets} | ${v.ranked} | ${rows.filter((x:any)=>x.status==='ranked').length} | ${rows.filter((x:any)=>x.status==='rankingFailed').length} | ${v.selectedWallets} | ${v.analysedWallets??0} |`;}).join('\n')+
 `

Selected-wallet counts overlap between protocols; the overall wallet total is deduplicated. Shared Spark/Morpho isolated markets use one physical identity.

## Chains

| Chain | Physical markets | Routes | Verified routes |
|---|---:|---:|---:|
`+
 Object.entries(r.byNetwork).map(([n,v]:[string,any])=>`| ${networkNames[n as NetworkId]} | ${v.markets} | ${v.routes} | ${v.rankedRoutes} |`).join('\n')+
 `

## Accounting and coverage

${r.apiQuota?`The public Morpho API returned HTTP ${r.apiQuota.httpStatus} with Retry-After ${r.apiQuota.retryAfterSeconds} seconds. Further catalog calls are paused. ${s.walletsUsingNativeMorphoFallback} wallet snapshots use direct current-state checks against known market identities; additional markets, vault deposits and owned/curated vault discovery remain incomplete. No historical balances or prices are substituted.\n\n`:''}Wallet APR uses the same Wallet Overview functions and includes verified protocol interest, intrinsic yield and matched Merkl incentives. Unknown rates/prices are not guessed. Cookbook eligibility is strictly APR >14%, health factor >1, positive net value and no bad debt. Borrowing-position counts exclude deposits and repeated asset rows.

Each market uses one native snapshot block for its debt routes; different markets may use different fresh blocks to avoid unavailable archive state. Multi-token pool debt is compared in USD using observed prices at aggregation time. Fluid owner rankings use native vault debt units, with each NFT counted once across smart-debt routes. Token-denominated rankings use exact integers.

Scope is configured supported lending deployments. Sky, Ethena, Uniswap and Pendle have no collateralized borrowing markets in their integrations. Native errors, bounded discovery warnings and failed historical lookups are retained in the JSON evidence. Top-three rankings are never asserted for unverified routes. Global full-coverage flag: **${r.complete}**.

Evidence: [savings-borrower-scan.json](savings-borrower-scan.json). Runner: [analyse-savings-borrowers.ts](../scripts/analyse-savings-borrowers.ts). Resume with \`npx tsx scripts/analyse-savings-borrowers.ts\`; add \`--retry-failed\` to retry failed rankings.
`;
}
export function renderPendleScanReport(r:any){
 const s=r.summary,names:Record<string,string>={'aave-v3':'Aave v3','aave-v4':'Aave v4','aave-horizon':'Aave Horizon',morpho:'Morpho',spark:'Spark',fluid:'Fluid',euler:'Euler',compound:'Compound',lista:'Lista DAO','curve-llamalend':'Curve LlamaLend'};
 const totals:[string,number][]=[['Unexpired registry PT identities selected',s.registeredPtAssets],['PT collateral assets with matching on-chain maturity',s.confirmedUnexpiredPtAssets],['Discovered physical markets',s.eligiblePhysicalMarkets],['Collateral/debt routes examined',r.routes.length],['Fully reconciled market rankings',s.rankedMarkets],['Incomplete market rankings',s.eligiblePhysicalMarkets-s.rankedMarkets],['Distinct borrower addresses in verified indexes',s.walletsDiscoveredInVerifiedIndexes],['Top-three owner selections before wallet deduplication',s.physicalMarketSelections],['Unique selected wallets',s.uniqueWallets],['Wallets checked through all-network Overview',s.analysedWallets],['Position records examined',s.positionsAnalysed],['Verified borrowing positions',s.borrowingPositionsAnalysed],['Positions qualifying above 14% APR and health factor above 1',s.qualifyingPositions],['New Cookbook positions',s.newCookbookPositions],['Existing qualifying Cookbook positions refreshed',s.existingCookbookPositionsRefreshed],['Wallet-history entries updated',s.historyWalletsUpdated],['New wallet-history addresses',s.newHistoryWallets],['Wallets with at least three verified borrowing positions',s.testCaseEligibleWallets],['New test-case addresses',s.testCasesAdded],['Wallets with incomplete protocol coverage',s.walletsWithIncompleteProtocolCoverage],['Wallets with incomplete or unrecorded reward coverage',s.walletsWithIncompleteRewardCoverage]];
 return `# Unexpired Pendle PT collateral borrower scan

Started: ${r.startedAt}. Last checkpoint: ${r.finishedAt}. Wallet processing: **${s.analysedWallets===s.uniqueWallets?'finished':'in progress'}**. Full discovery/valuation coverage: **${r.complete}**.

${r.method}

${r.selectionPolicy}

## Results

| Measure | Count |
|---|---:|
`+totals.map(([label,value])=>`| ${label} | ${value??0} |`).join('\n')+`

## Markets by protocol

| Protocol | Discovered physical markets | Fully ranked | Unique selected wallets | Wallets checked |
|---|---:|---:|---:|---:|
`+Object.entries(r.byProtocol).sort(([a],[b])=>(names[a]??a).localeCompare(names[b]??b)).map(([p,v]:[string,any])=>`| ${names[p]??p} | ${v.markets} | ${v.ranked} | ${v.selectedWallets} | ${v.analysedWallets??0} |`).join('\n')+`

## Markets by network

| Network | Physical markets | Routes | Ranked routes |
|---|---:|---:|---:|
`+Object.entries(r.byNetwork).map(([n,v]:[string,any])=>`| ${networkNames[n as NetworkId]} | ${v.markets} | ${v.routes} | ${v.rankedRoutes} |`).join('\n')+`

## Coverage and accounting

Catalogs: **${s.completeCatalogs} complete**, **${s.partialCatalogs} partial**, **${s.failedCatalogs} failed** across ${s.catalogs} protocol/network checks. Top-three selections are withheld for ${s.eligiblePhysicalMarkets-s.rankedMarkets} physical markets with incomplete borrower rankings (${s.failedRoutes} failed routes).

${r.apiQuota?'The prior Morpho API Retry-After window was honoured. Native CreateMarket logs were attempted; unavailable history providers were replaced by explicit current-state checks against known market identities, with partial catalog coverage retained. Additional markets, Morpho vaults and associated-vault wallet discovery may be missing.':''}

Every selected wallet is checked once across supported networks with the Wallet Overview readers, current prices, live PT implied APY and verified Merkl incentives. Incomplete networks, rates and positions are reported as unknown. The per-network batch lookup budget is ${r.walletNetworkBudgetMs??180000} ms; unavailable reward/campaign checks are bounded and unverified incentives are excluded. Readable positions can qualify only when their own prices, rates and health are verified. Saved historical balances and rates were not substituted.

Cookbook eligibility requires APR strictly above 14%, health factor above 1, positive net value and no configured bad debt. All qualifying positions in each selected wallet are considered, including other collateral assets and protocols. Existing entries are refreshed rather than duplicated. Wallet history preserves manual collateral prices and alert preferences. Test cases require at least three actual borrowing positions, not token rows or deposits; qualifying addresses already listed are retained.

Sky, Ethena, Uniswap and Pendle integrations have no supported collateralized borrowing markets. Protocol wallet counts can overlap; the total wallet count is deduplicated. Exact native integer debt is used for single-token rankings. Multi-token pools require verified USD conversions, and repeated debt claims across collateral routes count once.

Evidence: [pendle-pt-borrower-scan.json](pendle-pt-borrower-scan.json). Outputs: [Cookbook](cookbook.json), [wallet history](wallet-history.json), [test cases](test-cases.json). [Method and resume instructions](../docs/pendle-pt-borrower-scan.md).
`;
}
async function run(){
 if(process.env.HTTPS_PROXY||process.env.HTTP_PROXY)setGlobalDispatcher(new EnvHttpProxyAgent());
 let quotaBlocked=false;let quotaEvidence:any;try{const prior=await json('analysis/savings-borrower-scan.json');quotaEvidence=prior.apiQuota;quotaBlocked=Date.parse(prior.apiQuota?.observedAt)+Number(prior.apiQuota?.retryAfterSeconds)*1000>Date.now();}catch{}
 globalThis.fetch=createSavingsBatchFetch(globalThis.fetch,{blockMorpho:Boolean(quotaBlocked||process.argv.includes('--cached-only')||process.env.SAVINGS_MORPHO_NATIVE_FALLBACK)});
 await mkdir(CACHE,{recursive:true});
 const lockPath=`${CACHE}/batch.lock`;try{const f=await open(lockPath,'wx');await f.writeFile(String(process.pid));await f.close();}catch{let active=false;try{process.kill(Number(readFileSync(lockPath,'utf8')),0);active=true;}catch{}if(active)throw Error('This borrower batch is already running.');try{unlinkSync(lockPath);}catch{}const f=await open(lockPath,'wx');await f.writeFile(String(process.pid));await f.close();}
 process.once('exit',()=>{try{if(readFileSync(lockPath,'utf8')===String(process.pid))unlinkSync(lockPath);}catch{}});
 if(COOKBOOK_MIN_APR!==.14||testCasesMinimumPositions!==3)throw Error('Batch policy requires APR >14% and at least three borrowing positions');
 const configHash=hash(await readFile('config/token-matches.json','utf8'));
 const pendleFile=PT_MODE?await json('analysis/pendle-assets.json'):undefined;
 const assets:any[]=PT_MODE?activePendlePtAssets(pendlePtStrategyAssets(pendleFile)).map(a=>({group:a.id,label:a.label,addresses:{[a.network]:a.address},expiry:a.expiry,symbol:a.symbol})):Object.entries(configuredTokenRegistry).filter(([,t])=>t.category==='Savings stablecoin'&&t.intrinsicOracles?.length).map(([group,t])=>({group,addresses:t.addresses,sources:t.intrinsicOracles}));
 let report:any;try{report=await json(REPORT);if(report.configSha256!==configHash)throw Error('Token config changed; use a new report before resuming');}catch(e){if((e as any).code!=='ENOENT')throw e;report={schemaVersion:1,startedAt:new Date().toISOString(),configSha256:configHash,method:'All supported lending protocols and chains. Configured Savings stablecoins with verified 30-day intrinsic sources; fresh quote failures are reported and never treated as zero income. Exhaustive native borrower rankings per collateral/debt route, aggregated once per market/account/debt reserve and ranked by total USD debt for multi-debt pools, token debt otherwise. Top three DISTINCT wallet owners per physical market. Full Wallet Overview loaders across all chains, including current rewards. APR >14%, health factor >1, positive net value; no bad debt. Deduplicated wallets, positions, history and cases.',policy:{topWalletsPerMarket:3,minimumAprExclusive:.14,minimumHealthFactorExclusive:1,testCaseMinimumBorrowingPositions:3,minimumLiquidityUsd:null},assets,catalogs:[],routes:[],rates:[],markets:[],wallets:[],snapshots:{},nonBorrowingProtocols:['Sky','Ethena','Uniswap v2/v3/v4','Pendle']};await save(REPORT,report);}
 if(PT_MODE){if(report.assets?.length)assets.splice(0,assets.length,...report.assets);report.selectionKind='unexpired-registered-Pendle-PT';report.walletNetworkBudgetMs=Number(process.env.PT_WALLET_NETWORK_BUDGET_MS??180000);report.registrySha256??=hash(await readFile('analysis/pendle-assets.json','utf8'));if(quotaBlocked)report.apiQuota=quotaEvidence;report.method='All configured supported lending protocols/chains; exact unexpired Pendle PT collateral addresses from the frozen registry selection. Native Morpho CreateMarket scans avoid the active public API retry window. Exhaustive current native borrower debt reconciliation. Top 3 distinct owners per physical market; no liquidity minimum. All selected wallets analysed across supported networks through Wallet Overview, verified APR >14%, health factor >1, positive equity, no bad debt; no duplicate wallets or positions.';}
 const clients=new Map<NetworkId,Promise<ChainClient>>();
 async function clientFor(network:NetworkId){
  if(!clients.has(network))clients.set(network,(async()=>{
   const c=makeClient(network,process.env[`${network.toUpperCase()}_ARCHIVE_RPC_URL`],undefined,{retryCount:1});if(await c.getChainId()!==networks[network].id)throw Error('Wrong network');
   const b=report.snapshots[network]?.number?BigInt(report.snapshots[network].number):await c.getBlockNumber();const h=await c.getBlock({blockNumber:b});
   report.snapshots[network]={number:String(b),timestamp:Number(h.timestamp)};
   const cache=new Map<string,Promise<any>>();
   const archive=makeClient(network,network==='ethereum'?'https://eth.drpc.org':networks[network].defaultRpc,undefined,{retryCount:1});
   const logs=network==='ethereum'?makeClient(network,'https://ethereum-rpc.publicnode.com',undefined,{retryCount:1}):archive;
   const verified=new Map<string,Promise<void>>();
   const fallback=async(name:string,args:any[])=>{const alternate=name==='getLogs'?logs:archive;const key=name==='getLogs'?'logs':'archive';if(!verified.has(key))verified.set(key,alternate.getChainId().then(id=>{if(id!==networks[network].id)throw Error('Wrong fallback chain');}));await verified.get(key);return (alternate as any)[name](...args);};
   const memo=(name:string)=>(...args:any[])=>{const key=stringify([name,args]);if(!cache.has(key)){const p=(c as any)[name](...args).catch((e:unknown)=>['getBytecode','getLogs'].includes(name)?fallback(name,args):Promise.reject(e));cache.set(key,p);p.catch(()=>cache.delete(key));}return cache.get(key);};
   return {...c,getBlockNumber:async()=>b,readContract:memo('readContract'),getLogs:memo('getLogs'),getBytecode:memo('getBytecode'),multicall:memo('multicall')} as ChainClient;
  })());return clients.get(network)!;
 }
 const rankingClients=new Map<string,Promise<ChainClient>>();
 async function rankingClient(m:DiscoveryMarket){const key=marketKey(m);if(!rankingClients.has(key))rankingClients.set(key,(async()=>{const client=await clientFor(m.network),head=await makeClient(m.network).getBlockNumber();report.rankingSnapshots??={};report.rankingSnapshots[key]={number:String(head),checkedAt:new Date().toISOString()};return{...client,getBlockNumber:async()=>head}as ChainClient;})());return rankingClients.get(key)!;}
 const assetFor=(network:NetworkId,address:string)=>assets.find(a=>a.addresses[network]?.toLowerCase()===address.toLowerCase());
 const exhaustive:typeof import('../server/market-readers.js').limited=async(items,read,warn)=>{const out:any[]=[];await pool(items,4,async item=>{try{out.push(await read(item));}catch{warn('Some market reads failed and remain unverified.');}});return out;};
 const sources:Record<string,{name:string;read:import('../server/market-readers.js').Reader}>={...marketReaders,euler:{name:'Euler',read:createEulerMarketReader(exhaustive,100000,true)},'aave-horizon':{name:'Aave Horizon',read:createAaveMarketReader(()=>AAVE_HORIZON.provider,'Aave Horizon')}};
 if(!report.catalogsComplete){
  const jobs=networkOrder.flatMap(network=>marketProtocolIds(network).map(protocol=>({network,protocol})));jobs.push({network:'ethereum',protocol:'aave-horizon'});
  await pool(jobs,3,async({network,protocol})=>{
   if(report.catalogs.some((c:any)=>c.network===network&&c.protocol===protocol&&c.status==='ok'))return;
   const warnings=new Set<string>();let found:DiscoveryMarket[]=[];let status='ok';
   try{
    const selected=assets.flatMap(a=>a.addresses[network]?[a.addresses[network]!]:[]),client=await clientFor(network),block=await client.getBlockNumber();
    if(PT_MODE&&!selected.length){found=[];
    }else if(PT_MODE&&protocol==='morpho'){
     let nextProgress=0;found=await readNativePtMorphoCatalog(client,network,block,assets,message=>{if(Date.now()>nextProgress){console.log('Native PT catalog',network,message);nextProgress=Date.now()+15000;}},message=>warnings.add(message));
    }else if(protocol==='morpho'){
     const q=createMorphoQuery(fetch,network,warnings);const ids=new Set<string>();
     for(let part=0;part<selected.length;part+=100){let skip=0,total=-1;const selectedPart=selected.slice(part,part+100);
     while(true){const d:any=await q(`{markets(first:100,skip:${skip},orderBy:UniqueKey,orderDirection:Desc,where:{chainId_in:[${networks[network].id}],collateralAssetAddress_in:${JSON.stringify(selectedPart)}}){items{marketId lltv collateralAsset{address symbol} loanAsset{address symbol}} pageInfo{count countTotal skip}}}`,{}),p=d.markets;
      if(!Array.isArray(p?.items)||p.pageInfo.skip!==skip||p.pageInfo.count!==p.items.length||!Number.isSafeInteger(p.pageInfo.countTotal)||total!==-1&&total!==p.pageInfo.countTotal)throw Error('Incomplete catalog');total=p.pageInfo.countTotal;
      for(const r of p.items){if(ids.has(r.marketId.toLowerCase())||!assetFor(network,r.collateralAsset.address))throw Error('Catalog identity mismatch');ids.add(r.marketId.toLowerCase());if(BigInt(r.lltv)<=0n)continue;
       found.push({targetId:'savings-batch',network,protocol:'Morpho',market:r.marketId,label:`${r.collateralAsset.symbol}/${r.loanAsset.symbol}`,block:String(block),supplyApr:0,borrowApr:null,totalSupplyApr:null,lltv:Number(r.lltv)/1e18,liquidityUsd:null,url:`https://app.morpho.org/${network}/market/${r.marketId}`,note:'Ranking-only catalog; current positions and APR require complete wallet analysis.',supplyAsset:{address:r.collateralAsset.address,name:r.collateralAsset.symbol,category:'Savings stablecoin'},borrowAsset:{address:r.loanAsset.address,name:r.loanAsset.symbol,category:'Other'}});
      }skip+=p.items.length;if(skip===total)break;if(!p.items.length||skip>total)throw Error('Pagination mismatch');
     }}
    }else{
     const source=sources[protocol];if(!source)throw Error('Unsupported reader');
     const target:Target={id:'savings-batch',network,supplied:'*',borrowed:'*',supplies:selected,borrows:[],allSupplies:selected,allBorrows:[],discovery:true,anySupply:false,anyBorrow:true};
     const rows=await source.read(client,network,block,[target],w=>warnings.add(w));
     found=rows.filter(r=>r.marketTokens?.borrowed&&r.marketTokens?.supplied&&assetFor(network,r.marketTokens.supplied)).map(r=>({...r,totalSupplyApr:null,liquidityUsd:null,supplyAsset:{address:r.marketTokens!.supplied,name:assetFor(network,r.marketTokens!.supplied)!.group,category:'Savings stablecoin' as const},borrowAsset:{address:r.marketTokens!.borrowed!,name:r.liquidity?.symbol??r.marketTokens!.borrowed!,category:'Other' as const}}));
    }
    if(warnings.size)status='partial';
   }catch{status='error';warnings.add('Catalog lookup failed; no zero-market or complete-coverage claim is made.');}
   report.routes=report.routes.filter((r:any)=>r.catalog!==`${network}:${protocol}`);report.routes.push(...found.map(m=>({id:routeKey(m),catalog:`${network}:${protocol}`,market:m,status:'pending'})));
   report.catalogs=report.catalogs.filter((c:any)=>c.network!==network||c.protocol!==protocol);report.catalogs.push({network,protocol,status,routes:found.length,warnings:[...warnings],checkedAt:new Date().toISOString()});
   await save(REPORT,report);console.log('Catalog',network,protocol,status,found.length);
  });
  report.catalogsComplete=true;await save(REPORT,report);
 }
 const groups=[...new Set<string>(report.routes.map((r:any)=>assetFor(r.market.network,r.market.supplyAsset.address)!.group))];
 if(!PT_MODE)await pool(groups,4,async group=>{if(report.rates.some((r:any)=>r.group===group))return;const a=assets.find(a=>a.group===group)!;const network=networkOrder.find(n=>a.addresses[n])!;let quote;try{quote=await savingsRateService.quote(group,{network});}catch{}
  report.rates.push({group,verified:quote?.apr!==null&&Number.isFinite(quote?.apr)&&quote?.source?.windowDays===30,quote:quote??null,checkedAt:new Date().toISOString()});await save(REPORT,report);console.log('30-day source',group,report.rates.at(-1).verified?'verified':'unavailable');
 });
 const verified=new Set(report.rates.filter((r:any)=>r.verified).map((r:any)=>r.group));
 // Prefer the Spark reader for shared isolated markets; keep each actual collateral/debt route once.
 const distinct=new Map<string,any>();for(const r of report.routes){const old=distinct.get(r.id);if(!old||r.market.protocol==='Spark')distinct.set(r.id,r);}
 report.routes=[...distinct.values()];if(PT_MODE)for(const r of report.routes){const a=assetFor(r.market.network,r.market.supplyAsset.address);r.market.supplyAsset={...r.market.supplyAsset,category:'Other',pendlePt:{id:a.group,expiry:a.expiry,chainId:networks[r.market.network as NetworkId].id}};}await save(REPORT,report);
 if(PT_MODE){report.ptMaturities??=[];const abi=parseAbi(['function expiry() view returns(uint256)']);await pool(groups,4,async group=>{if(report.ptMaturities.some((v:any)=>v.group===group))return;const a=assets.find(a=>a.group===group)!,network=networkOrder.find(n=>a.addresses[n])!;let valid=false,observedExpiry:string|undefined;try{const client=await clientFor(network),block=await client.getBlockNumber(),[expiry,header]=await Promise.all([client.readContract({address:a.addresses[network] as Address,abi,functionName:'expiry',blockNumber:block}),client.getBlock({blockNumber:block})]);observedExpiry=new Date(Number(expiry)*1000).toISOString();valid=expiry>header.timestamp&&expiry>BigInt(Math.floor(Date.now()/1000))&&observedExpiry===a.expiry;}catch{}report.ptMaturities.push({group,network,valid,observedExpiry,registryExpiry:a.expiry,checkedAt:new Date().toISOString()});});for(const route of report.routes)if(!report.ptMaturities.some((v:any)=>v.group===assetFor(route.market.network,route.market.supplyAsset.address)?.group&&v.valid)){route.status='ineligible';route.reason='PT maturity could not be confirmed as unexpired by its own contract.';}await save(REPORT,report);}
 if(process.argv.includes('--catalog-only'))return;
 const retryProtocol=process.argv.find(a=>a.startsWith('--retry-protocol='))?.split('=')[1];
 const retryRoute=(r:any)=>process.argv.includes('--retry-failed')&&(!retryProtocol||r.market.protocol===retryProtocol);
 const reuseSelection=!process.argv.includes('--retry-failed')&&Array.isArray(report.distinctWallets)&&report.markets.length>0&&report.routes.every((r:any)=>r.status!=='pending');
 if(!reuseSelection){
 // All routes within a market must share a fresh block. Retain completed markets on resume.
 const incompleteKeys=new Set(report.routes.filter((r:any)=>r.status==='pending'||r.status==='rankingFailed'&&retryRoute(r)).map((r:any)=>marketKey(r.market)));
 for(const r of report.routes)if(incompleteKeys.has(marketKey(r.market))){if(r.status==='rankingFailed'){r.attempts??=[];r.attempts.push({failedAt:new Date().toISOString(),stage:r.failureStage,kind:r.failureKind});}r.status='pending';delete r.ranking;delete r.failureStage;}
 await save(REPORT,report);
 await pool(report.routes,4,async(r:any)=>{
  if(['ranked','ineligible'].includes(r.status)||r.status==='rankingFailed'&&!retryRoute(r))return;
  const m:DiscoveryMarket=r.market; // Configured verified sources determine eligibility; a temporary quote outage must not skip a market's wallets.
  let stage='Starting',nextProgress=Date.now()+30000;try{
   const c=await rankingClient(m),signal=AbortSignal.timeout(m.protocol==='Fluid'?600000:180000),ranking=await indexStrategyBorrowers(m,s=>{stage=s;if(Date.now()>=nextProgress){console.log('Progress',m.network,m.protocol,m.market,s);nextProgress=Date.now()+30000;}},signal,c,c,undefined,{inventory:true,anyAaveMode:true,hintsOnly:process.argv.includes('--hints-only'),...(PT_MODE?{morphoUsers:pendleMorphoBorrowerHints,morphoMoreUsers:knownBorrowerUniverse}:{}),aaveUsers:async(v,t,b)=>PT_MODE?[...new Set([...(await savingsAaveUsers(m.network,c,v,t,b,signal).catch(()=>[])),...await knownBorrowerUniverse()])]:savingsAaveUsers(m.network,c,v,t,b,signal)});
   r.status='ranked';r.ranking={block:String(ranking.block),checkedAt:ranking.checkedAt,decimals:ranking.decimals,candidates:ranking.candidates.map(x=>({...x,rawBorrowed:String(x.rawBorrowed)}))};r.activeBorrowers=ranking.candidates.length;
   console.log('Ranked',m.network,m.protocol,m.label,ranking.candidates.length);
  }catch(error){r.status='rankingFailed';r.failureStage=stage;const text=String(error);r.failureKind=/429|rate.limit|too many|high consumption/i.test(text)?'rate-limit':/InvalidParams|invalid param/i.test(text)?'rpc-parameters':/timeout|timed out|abort/i.test(text)?'timeout':/incomplete|reconcile/i.test(text)?'incomplete-index':'provider-or-contract';console.log('Ranking failed',m.network,m.protocol,m.label,stage,r.failureKind);}
  await save(REPORT,report);
 });
 report.markets=[];const markets=new Map<string,any[]>();for(const r of report.routes.filter((r:any)=>r.status!=='ineligible')){const k=marketKey(r.market);markets.set(k,[...(markets.get(k)??[]),r]);}
 await pool([...markets.entries()],3,async([key,routes])=>{
  const m=routes[0].market,entry:any={key,network:m.network,protocol:m.protocol,market:m.market,routes:routes.length,status:'rankingFailed'};
  if(routes.every(r=>r.status==='ranked'))try{
   const tokens=[...new Set<string>(routes.map(r=>r.market.borrowAsset.address.toLowerCase()))];let prices=new Map<string,number>();if(tokens.length>1&&m.protocol!=='Fluid'){const c=await clientFor(m.network);prices=await walletPrices(c,m.network,await makeClient(m.network).getBlockNumber(),tokens.map(address=>({address:address as Address,decimals:routes.find(r=>r.market.borrowAsset.address.toLowerCase()===address)!.ranking.decimals})));}
   const ranked=aggregateBorrowers(routes.map(r=>({market:r.market,ranking:r.ranking,price:prices.get(r.market.borrowAsset.address.toLowerCase())})));entry.status='ranked';entry.activeWallets=ranked.length;entry.topBorrowers=ranked.slice(0,3);
  }catch{entry.reason='Complete debt aggregation or USD conversion could not be verified';}
  report.markets.push(entry);
 });
 for(const r of report.routes)if(r.status==='ranked')r.topBorrowers=aggregateBorrowers([{market:r.market,ranking:r.ranking}]).slice(0,3);
 report.selectionPolicy='Top three distinct owners per verified collateral/debt market route, plus the top three aggregate-debt owners where every route in a physical market could be verified. A partial physical-pool check never invalidates a fully verified pair ranking. Wallet addresses are analysed once across all selections.';
 report.distinctWallets=[...new Set<string>([...(PT_MODE?[]:report.routes.flatMap((r:any)=>r.topBorrowers?.map((b:any)=>b.address)??[])),...report.markets.flatMap((m:any)=>m.topBorrowers?.map((b:any)=>b.address)??[])])].sort();if(PT_MODE)report.selectionPolicy='Top three distinct owners by aggregate borrowed amount per fully verified physical PT-collateral market. Repeated routes, debt reserves and smart-account claims are deduplicated. Pools with incomplete route rankings are reported and excluded from top-three claims.';report.selectionFrozenAt=new Date().toISOString();await save(REPORT,report);
 }
 if(process.argv.includes('--rank-only'))return;
 // Serial file writes preserve user prices/alerts and existing entries. Full snapshots stay in temporary storage.
 let queue=Promise.resolve();const persist=(job:()=>Promise<void>)=>{const p=queue.then(job);queue=p.catch(()=>{});return p;};
 await pool(report.distinctWallets as string[],2,async address=>{
  const previous=report.wallets.find((w:any)=>w.address===address);
  if(previous?.status==='analysed'){let existing:any;try{existing=await json(`${CACHE}/${address}.json`);}catch{}if(!existing||Date.parse(existing.updatedAt)<=Date.parse(previous.checkedAt))return;}
  console.log('Wallet',address);
  try{
   let portfolio:Portfolio;
   let cached:any;try{cached=await json(`${CACHE}/${address}.json`);}catch{}
   const cacheValid=cached&&cached.address?.toLowerCase()===address&&Date.parse(cached.updatedAt)>=Date.parse(report.startedAt);
   if(!cacheValid&&process.argv.includes('--cached-only'))return;
   if(cacheValid)portfolio=cached;
   else{const [raw,rewards]=await Promise.all([loadSavingsBatchPortfolio(getAddress(address)),(PT_MODE?readBorrowerMerkl:readMerklRewards)(getAddress(address)).catch(()=>unavailableMerkl(address))]);const applied=applyMerklApr(raw,rewards);portfolio=Object.assign(applied.portfolio,{batchRewardCoverage:{balanceStatus:rewards.status,aprStatus:rewards.aprStatus??'error',checkedAt:rewards.updatedAt,matches:applied.matches.length,unapplied:applied.unapplied.length}});await save(`${CACHE}/${address}.json`,portfolio);}
   await persist(async()=>{
    const old=parseCookbook(await json('analysis/cookbook.json')),oldIds=new Set(cookbookPositions(old).map(p=>`${p.address.toLowerCase()}:${p.chain}:${p.protocolId}:${p.position.id.toLowerCase()}`));
    const next=updateCookbook(old,portfolio);await save('analysis/cookbook.json',next);const entries=cookbookPositions(next).filter(p=>p.address.toLowerCase()===address&&p.verification==='verified');
    const count=borrowingPositionCount(portfolio),cases=parseTestCases(await json('analysis/test-cases.json')),added=qualifiesForTestCases(count)&&!cases.some(a=>a.toLowerCase()===address);if(added)await save('analysis/test-cases.json',parseTestCases([...cases,getAddress(address)]));
    const history=parseWalletHistory(await json('analysis/wallet-history.json')),historyNew=!history.wallets.some(w=>w.address.toLowerCase()===address);await save('analysis/wallet-history.json',mergeWalletHistory(history,{version:1,wallets:[{address,lastCheckedAt:new Date().toISOString(),manualLiquidationPrices:[]}]}));
    const positions=walletPositionSummary(portfolio),entry={address,status:'analysed',checkedAt:portfolio.updatedAt,snapshotSha256:hash(JSON.stringify(portfolio)),rewardCoverage:(portfolio as any).batchRewardCoverage??{status:'not-recorded',note:'Reward matching used Wallet Overview functions; no independent reward completeness claim.'},borrowingPositions:count,testCaseEligible:qualifiesForTestCases(count),addedToTestCases:added||previous?.addedToTestCases||false,addedToHistory:historyNew||previous?.addedToHistory||false,positions,qualifyingPositions:positions.filter(p=>p.qualifies).length,cookbookVerifiedPositions:entries.length,cookbookAdded:(previous?.cookbookAdded??0)+entries.filter(p=>!oldIds.has(`${p.address.toLowerCase()}:${p.chain}:${p.protocolId}:${p.position.id.toLowerCase()}`)).length,protocolCoverage:portfolio.protocols.map(p=>({protocol:p.id,chain:p.chain,status:p.status,message:p.message,balanceDiscoveryComplete:p.balanceDiscoveryComplete})),networks:portfolio.networks};
    report.wallets=report.wallets.filter((w:any)=>w.address!==address);report.wallets.push(entry);await save(REPORT,report);console.log('Analysed',address,count,'debts;',entry.qualifyingPositions,'qualifying;',report.wallets.length,'/',report.distinctWallets.length);
   });
  }catch{await persist(async()=>{report.wallets=report.wallets.filter((w:any)=>w.address!==address);report.wallets.push({address,status:'analysisFailed',reason:'Full wallet analysis or persistence failed; retry required.'});await save(REPORT,report);});console.log('Wallet failed',address);}
 });
 report.finishedAt=new Date().toISOString();report.summary={configuredSavingsGroups:assets.length,groupsFoundInMarkets:groups.length,verified30DayGroups:verified.size,catalogs:report.catalogs.length,completeCatalogs:report.catalogs.filter((c:any)=>c.status==='ok').length,partialCatalogs:report.catalogs.filter((c:any)=>c.status==='partial').length,failedCatalogs:report.catalogs.filter((c:any)=>c.status==='error').length,eligiblePhysicalMarkets:report.markets.length,rankedMarkets:report.markets.filter((m:any)=>m.status==='ranked').length,rankedRoutes:report.routes.filter((r:any)=>r.status==='ranked').length,failedRoutes:report.routes.filter((r:any)=>r.status==='rankingFailed').length,borrowerSelections:report.routes.reduce((s:number,r:any)=>s+(r.topBorrowers?.length??0),0),physicalMarketSelections:report.markets.reduce((s:number,m:any)=>s+(m.topBorrowers?.length??0),0),uniqueWallets:report.distinctWallets.length,analysedWallets:report.wallets.filter((w:any)=>w.status==='analysed').length,qualifyingPositions:report.wallets.reduce((s:number,w:any)=>s+(w.qualifyingPositions??0),0),newCookbookPositions:report.wallets.reduce((s:number,w:any)=>s+(w.cookbookAdded??0),0),testCaseEligibleWallets:report.wallets.filter((w:any)=>w.testCaseEligible).length,testCasesAdded:report.wallets.filter((w:any)=>w.addedToTestCases).length,newHistoryWallets:report.wallets.filter((w:any)=>w.addedToHistory).length,walletsWithIncompleteProtocolCoverage:report.wallets.filter((w:any)=>w.protocolCoverage?.some((p:any)=>p.status!=='ok'&&p.balanceDiscoveryComplete!==true)).length};
 if(PT_MODE){report.summary.registeredPtAssets=assets.length;report.summary.ptCollateralAssetsFound=groups.length;report.summary.confirmedUnexpiredPtAssets=report.ptMaturities.filter((p:any)=>p.valid).length;report.summary.historyWalletsUpdated=report.wallets.filter((w:any)=>w.status==='analysed').length;report.summary.existingCookbookPositionsRefreshed=report.wallets.reduce((sum:number,w:any)=>sum+Math.max(0,(w.cookbookVerifiedPositions??0)-(w.cookbookAdded??0)),0);report.summary.walletsWithIncompleteRewardCoverage=report.wallets.filter((w:any)=>w.status==='analysed'&&(w.rewardCoverage?.aprStatus!=='ok'||w.rewardCoverage?.balanceStatus!=='ok')).length;delete report.summary.configuredSavingsGroups;delete report.summary.verified30DayGroups;delete report.summary.groupsFoundInMarkets;}
 report.byProtocol=Object.fromEntries([...new Set<string>(report.catalogs.map((c:any)=>c.protocol))].map(protocol=>{const names:Record<string,string>={'aave-v3':'Aave v3','aave-v4':'Aave v4','aave-horizon':'Aave Horizon',morpho:'Morpho',spark:'Spark',fluid:'Fluid',euler:'Euler',compound:'Compound',lista:'Lista DAO','curve-llamalend':'Curve LlamaLend'};const markets=report.markets.filter((m:any)=>m.protocol===names[protocol]);return[protocol,{markets:markets.length,ranked:markets.filter((m:any)=>m.status==='ranked').length,selectedWallets:new Set((PT_MODE?report.markets.filter((m:any)=>m.protocol===names[protocol]).flatMap((m:any)=>m.topBorrowers?.map((b:any)=>b.address)??[]):report.routes.filter((r:any)=>r.market.protocol===names[protocol]).flatMap((r:any)=>r.topBorrowers?.map((b:any)=>b.address)??[]))).size}];}));
 report.complete=report.summary.partialCatalogs===0&&report.summary.failedCatalogs===0&&report.summary.failedRoutes===0&&report.markets.every((m:any)=>m.status==='ranked')&&report.distinctWallets.every((a:string)=>report.wallets.some((w:any)=>w.address===a&&w.status==='analysed'))&&report.summary.walletsWithIncompleteProtocolCoverage===0;
 report.summary.positionsAnalysed=report.wallets.reduce((sum:number,w:any)=>sum+(w.positions?.length??0),0);
 report.summary.borrowingPositionsAnalysed=report.wallets.reduce((sum:number,w:any)=>sum+(w.borrowingPositions??0),0);
 for(const [protocol,stats] of Object.entries(report.byProtocol) as [string,any][]){const names:Record<string,string>={'aave-v3':'Aave v3','aave-v4':'Aave v4','aave-horizon':'Aave Horizon',morpho:'Morpho',spark:'Spark',fluid:'Fluid',euler:'Euler',compound:'Compound',lista:'Lista DAO','curve-llamalend':'Curve LlamaLend'};const selected=new Set((PT_MODE?report.markets.filter((m:any)=>m.protocol===names[protocol]).flatMap((m:any)=>m.topBorrowers?.map((b:any)=>b.address)??[]):report.routes.filter((r:any)=>r.market.protocol===names[protocol]).flatMap((r:any)=>r.topBorrowers?.map((b:any)=>b.address)??[])));stats.analysedWallets=report.wallets.filter((w:any)=>w.status==='analysed'&&selected.has(w.address)).length;}
 report.summary.walletsUsingNativeMorphoFallback=report.wallets.filter((w:any)=>w.protocolCoverage?.some((p:any)=>p.protocol==='morpho'&&p.message?.includes('Public Morpho catalog unavailable'))).length;
 report.summary.walletsDiscoveredInVerifiedIndexes=new Set(report.routes.flatMap((r:any)=>r.ranking?.candidates?.map((c:any)=>c.address.toLowerCase())??[])).size;
 report.byNetwork=Object.fromEntries(networkOrder.map(network=>[network,{markets:report.markets.filter((m:any)=>m.network===network).length,routes:report.routes.filter((r:any)=>r.market.network===network).length,rankedRoutes:report.routes.filter((r:any)=>r.market.network===network&&r.status==='ranked').length}]));
 await save(REPORT,report);await writeFile(PT_MODE?'analysis/pendle-pt-borrower-scan-report.md':'analysis/savings-borrower-scan-report.md',PT_MODE?renderPendleScanReport(report):renderSavingsScanReport(report));console.log('FINISHED',JSON.stringify(report.summary));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run().catch(()=>{console.error('Batch stopped. Checkpoints and previous files were preserved; inspect the checkpoint and rerun to resume.');process.exitCode=1;});
