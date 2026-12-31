import { expect, it, vi } from 'vitest';
import { createStrategyBorrowerService, borrowerIndexFailure, strategyIntrinsicQuotes } from '../server/strategy-borrowers';
import { rankBorrowers, borrowerLogs, indexStrategyBorrowers, v4BorrowerHints } from '../server/strategy-borrower-index';
import { snapshot } from './fixtures/cookbook';
import { emptyCookbook, updateCookbook, cookbookPositions } from '../src/cookbook';
import type { DiscoveryMarket } from '../src/market-discovery';
import type { StrategyBorrowerPage } from '../src/strategy-borrowers';
const market:DiscoveryMarket={targetId:'test',protocol:'Morpho',network:'ethereum',market:'0x'+'1'.repeat(64),label:'Test',liquidityUsd:100,supplyApr:0,borrowApr:.05,lltv:.86,block:'123',url:'https://app.morpho.org/',note:'',supplyAsset:{address:'0x0b2b2b2076d95dda7817e785989fe353fe955ef9',name:'sUSDai',category:'Savings stablecoin',intrinsicApr:.08},borrowAsset:{address:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',name:'USDC',category:'Stablecoin'},totalSupplyApr:.08};
const candidates=Array.from({length:12},(_,i)=>({address:'0x'+(i+1).toString(16).padStart(40,'0'),account:'0x'+(i+1).toString(16).padStart(40,'0'),rawBorrowed:BigInt(12-i)*1000000n}));
async function ready(service:ReturnType<typeof createStrategyBorrowerService>,id:string,offset=0,jobId?:string){let result=service.poll(id,offset,jobId);await vi.waitFor(()=>{result=service.poll(id,offset,result.jobId);expect(result.status).toBe('ready')});return result as StrategyBorrowerPage;}
it('paginates five largest borrowers in a pinned session, caches retries and persists only checked positions',async()=>{
 const record=vi.fn(async()=>{}),analyse=vi.fn(async (_m,c)=>snapshot(.3,'2026-11-29T10:00:00.000Z',c.address));
 const service=createStrategyBorrowerService({index:async()=>({block:123n,checkedAt:'2026-11-29T10:00:00.000Z',decimals:6,candidates}),analyse,cookbook:{record,read:async()=>({data:emptyCookbook(),persistence:{mode:'github',synced:true}})}}),id=service.register(market);
 const one=await ready(service,id);expect(one.entries.map(e=>e.borrowedAmount)).toEqual(['12','11','10','9','8']);expect(one.nextOffset).toBe(5);expect(one.hasMore).toBe(true);expect(one.cookbook).toMatchObject({qualifying:5,synced:true});expect(record).toHaveBeenCalledWith(expect.anything(),{positionOnly:true});
 expect(service.poll(id,0,one.jobId)).toEqual(one);expect(analyse).toHaveBeenCalledTimes(5);
 const two=await ready(service,id,5,one.jobId),three=await ready(service,id,10,one.jobId);expect(two.entries[0].rank).toBe(6);expect(three.entries.map(e=>e.borrowedAmount)).toEqual(['2','1']);expect(three.hasMore).toBe(false);expect(three.total).toBe(12);expect(analyse).toHaveBeenCalledTimes(12);
});
it('leaves private wallets out of the list, without a gap in the ranks',async()=>{
 vi.stubEnv('PRIVATE_WALLETS',`${candidates[0].address},${candidates[2].address}`);
 try{const service=createStrategyBorrowerService({index:async()=>({block:1n,checkedAt:'2026-11-29T10:00:00.000Z',decimals:6,candidates:[...candidates.slice(0,4),{...candidates[4],address:candidates[2].address}]}),analyse:async(_m,c)=>snapshot(.3,'2026-11-29T10:00:00.000Z',c.address)}),page=await ready(service,service.register(market));
 expect(page.total).toBe(2);expect(page.entries.map(e=>[e.rank,e.address])).toEqual([[1,candidates[1].address],[2,candidates[3].address]]);}finally{vi.unstubAllEnvs();}
});
it('isolates market sessions and keeps analysis failures visible without saving a guessed snapshot',async()=>{
 const record=vi.fn(async()=>{}),service=createStrategyBorrowerService({index:async()=>({block:1n,checkedAt:'2026-11-29T10:00:00.000Z',decimals:6,candidates:candidates.slice(0,2)}),analyse:async(_m,c)=>{if(c.address===candidates[0].address)throw Error('private-url');return snapshot(.1,'2026-11-29T10:00:00.000Z',c.address)},cookbook:{record,read:async()=>({data:emptyCookbook(),persistence:{mode:'local',synced:false}})}}),id=service.register(market),other=service.register({...market,market:'0x'+'2'.repeat(64)});
 const page=await ready(service,id);expect(page.entries[0].error).toBeTruthy();expect(JSON.stringify(page)).not.toContain('private-url');expect(page.cookbook.qualifying).toBe(0);expect(record).toHaveBeenCalledTimes(1);expect(()=>service.poll(other,0,page.jobId)).toThrow('expired');expect(()=>service.poll(id,10,page.jobId)).toThrow();
});
it('ranks exact raw debt beyond Number precision, suppresses zero balances and uses deterministic ties',()=>{
 const rows=rankBorrowers([{...candidates[0],rawBorrowed:90071992547409930001n},{...candidates[1],rawBorrowed:90071992547409930002n},{...candidates[2],rawBorrowed:0n}]);expect(rows.map(r=>r.address)).toEqual([candidates[1].address,candidates[0].address]);
});
it('position-only Cookbook refresh keeps unrelated saved positions and removes a checked below-threshold position',()=>{
 const first=snapshot(.3),second=structuredClone(first.protocols[0].positions[0]);second.id='other';first.protocols[0].positions.push(second);let data=updateCookbook(emptyCookbook(),first);
 const refreshed=snapshot(.1,'2026-11-29T10:00:00.000Z');refreshed.blockNumber='124';data=updateCookbook(data,refreshed,{positionOnly:true});const rows=cookbookPositions(data);expect(rows).toHaveLength(1);expect(rows[0].position.id).toBe('other');expect(rows[0].verification).toBe('verified');
});
it('never claims a partial historical log scan is a complete top-borrower list',async()=>{
 const client={getBytecode:async({blockNumber}:{blockNumber:bigint})=>blockNumber>=10n?'0x1234':undefined,getLogs:async()=>{throw Error('range unavailable')}};
 await expect(borrowerLogs(client as any,candidates[0].address as any,{},100n,undefined,()=>{},new AbortController().signal)).rejects.toThrow('range unavailable');
});

it('enumerates Fluid registry by vault, retries a failed multicall row, and ranks current debt without archive reads',async()=>{
 const vault='0x'+'4'.repeat(40),owner='0x'+'5'.repeat(40),getBytecode=vi.fn(),readContract=vi.fn(async(c:any)=>{
  if(c.functionName==='decimals')return 6;
  if(c.functionName==='totalPositions')return 4n;
  if(c.functionName==='getVaultEntireData')return {constantVariables:{vaultId:65n}};
  if(c.functionName==='getTokenConfig')return (c.args[0]===2n?66n:65n)<<192n;
  if(c.functionName==='positionByNftId')return [{owner,borrow:c.args[0]===1n?10n:c.args[0]===3n?0n:30n},{vault}];
  throw Error('unexpected call');
 });
 const client={getChainId:async()=>42161,getBlockNumber:async()=>100n,getBlock:async()=>({timestamp:1000n}),getBytecode,readContract,multicall:async({contracts}:any)=>Promise.all(contracts.map(async(c:any)=>c.functionName==='getTokenConfig'&&c.args[0]===4n?{status:'failure'}:{status:'success',result:await readContract(c)}))};
 const result=await indexStrategyBorrowers({...market,protocol:'Fluid',network:'arbitrum',market:vault},()=>{},new AbortController().signal,client as any);
 expect(result.candidates.map(c=>[c.positionId,c.rawBorrowed])).toEqual([['fluid-nft-4',30n],['fluid-nft-1',10n]]);expect(getBytecode).not.toHaveBeenCalled();expect(result.block).toBe(100n);
});

it('uses native Aave reserve IDs with gaps, handles absent stable debt tokens and filters the selected eMode',async()=>{
 const pool='0x'+'4'.repeat(40),col='0x'+'6'.repeat(40),variable='0x'+'7'.repeat(40),zero='0x'+'0'.repeat(40),users=candidates.slice(0,3).map(c=>c.address);
 const readContract=vi.fn(async(c:any)=>{
  if(c.functionName==='decimals')return 6;
  if(c.functionName==='getPoolDataProvider')return pool;
  if(c.functionName==='getReserveTokensAddresses')return c.args[0]===market.borrowAsset!.address?[pool,zero,variable]:[col,zero,variable];
  if(c.functionName==='getReserveData')return {id:7};
  if(c.functionName==='getUserConfiguration')return {data:1n<<15n};
  if(c.functionName==='getUserEMode')return c.args[0]===users[1]?0n:3n;
  if(c.functionName==='scaledTotalSupply')return 40n;
  if(c.functionName==='scaledBalanceOf')return c.args[0]===users[2]?20n:10n;
  if(c.functionName==='balanceOf'){expect(c.address).not.toBe(zero);return c.address===col?100n:c.args[0]===users[2]?20n:10n;}
  throw Error('unexpected call');
 });
 const client={getChainId:async()=>1,getBlockNumber:async()=>100n,getBlock:async()=>({timestamp:1000n}),getBytecode:async()=> '0x1234',getLogs:async()=>users.map(u=>({args:{onBehalfOf:u}})),readContract,multicall:async({contracts}:any)=>Promise.all(contracts.map(async(c:any)=>({status:'success',result:await readContract(c)})))};
 const result=await indexStrategyBorrowers({...market,protocol:'Aave v3',market:pool,modelledMode:{id:3,label:'Stablecoins',ltv:.9,lltv:.95}},()=>{},new AbortController().signal,client as any);
 expect(result.candidates.map(c=>c.address)).toEqual([users[2],users[0]]);
 const allModes=await indexStrategyBorrowers({...market,protocol:'Aave v3',market:pool},()=>{},new AbortController().signal,client as any,undefined,undefined,{anyAaveMode:true});
 expect(allModes.candidates.map(c=>c.address)).toEqual([users[2],users[0],users[1]]);
 const getLogs=vi.fn(async()=>{throw Error('Full history must not be needed for reconciled hints');});
 const hinted=await indexStrategyBorrowers({...market,protocol:'Aave v3',market:pool},()=>{},new AbortController().signal,{...client,getLogs} as any,undefined,undefined,{anyAaveMode:true,aaveUsers:async()=>users});
 expect(hinted.candidates.map(c=>c.address)).toEqual([users[2],users[0],users[1]]);expect(getLogs).not.toHaveBeenCalled();
 const incomplete=await indexStrategyBorrowers({...market,protocol:'Aave v3',market:pool},()=>{},new AbortController().signal,client as any,undefined,undefined,{anyAaveMode:true,aaveUsers:async()=>[users[0]]});
 expect(incomplete.candidates).toHaveLength(3);
});

it('reports the failed indexing stage without exposing RPC URLs or credentials',()=>{
 const message=borrowerIndexFailure(Error('HTTP 429 https://private.example/secret-token'),'Reading the Fluid registry and vault');
 expect(message).toContain('Reading the Fluid registry and vault');expect(message).toContain('request limit');expect(message).not.toContain('private.example');expect(message).not.toContain('secret-token');
 expect(borrowerIndexFailure(Error('Wrong borrower network'),'Verifying Plasma RPC network')).toContain('wrong chain');
});

it('shares a fresh verified discovery quote with borrower NPL and never copies expired or unrelated oracle data',async()=>{
 const {SUSDAI,SUSDAI_FEED,applyIntrinsicRates}=await import('../server/intrinsic-rates');
 const {positionMonthlyInterest}=await import('../src/monthly-interest');
 const now=Date.parse('2026-11-29T18:12:00.000Z'),quote={apr:.0798,verifiedAt:new Date(now-60000).toISOString(),note:'Verified 30-day oracle growth',source:{chain:'Ethereum' as const,oracle:SUSDAI_FEED,windowDays:30}};
 const selected={...market,supplyAsset:{...market.supplyAsset,intrinsicRate:quote}},protocol=snapshot(.3).protocols[0];protocol.positions[0].assets[0].address=SUSDAI;
 const unavailable=vi.fn(async()=>{throw Error('temporary private-provider failure')});
 const result=await applyIntrinsicRates([protocol],'ethereum',unavailable,undefined,strategyIntrinsicQuotes(selected,now));
 expect(unavailable).not.toHaveBeenCalled();expect(result[0].positions[0].assets[0].intrinsicSupplyRate).toEqual(quote);
 expect(positionMonthlyInterest(result[0].positions[0]).nplUsd).toBeCloseTo(1000*(.18+.0798)/12-500*.06/12);
 expect(strategyIntrinsicQuotes({...selected,network:'plasma'},now).size).toBe(1);
 for(const modified of [{...quote,verifiedAt:new Date(now-300001).toISOString()},{...quote,verifiedAt:new Date(now+1).toISOString()},{...quote,source:{...quote.source,oracle:'0x'+'9'.repeat(40)}},{...quote,verifiedAt:undefined}]){
  expect(strategyIntrinsicQuotes({...selected,supplyAsset:{...selected.supplyAsset,intrinsicRate:modified}},now).size).toBe(0);
 }
 const stale=await applyIntrinsicRates([protocol],'ethereum',unavailable,undefined,strategyIntrinsicQuotes(selected,now+300001));expect(stale[0].positions[0].assets[0].intrinsicSupplyRate?.apr).toBeNull();expect(positionMonthlyInterest(stale[0].positions[0]).nplUsd).toBeNull();
});

it('ranks Aave v4 USDe/USDT borrowers using verified reserve precision when ERC-20 metadata is unavailable', async()=>{
 const spoke='0xba1B3D55D249692b669A164024A838309B7508AF',hub='0x06002e9c4412CB7814a791eA3666D905871E536A';
 const usde='0x4c9edd5852cd905f086c759e8383e09bff1e68b3',usdt='0xdac17f958d2ee523a2206206994597c13d831ec7';
 const users=candidates.slice(0,3).map(c=>c.address);
 const readContract=vi.fn(async(c:any):Promise<any>=>{
  expect(c.blockNumber).toBe(100n);
  if(c.functionName==='decimals')throw Error('ERC20 metadata unavailable');
  if(c.functionName==='getSpokeDrawnShares')return 3n;
  if(c.functionName==='getSpokePremiumData')return [0n,0n];
  if(c.functionName==='getUserPosition')return {drawnShares:1n,premiumShares:0n,premiumOffsetRay:0n};
  if(c.functionName==='getReserveId')return c.args[1]===3n?7n:12n; // IDs are not Hub asset IDs.
  if(c.functionName==='getReserve')return c.args[0]===7n?{hub,assetId:3,underlying:usde,decimals:18}:{hub,assetId:6,underlying:usdt,decimals:6};
  if(c.functionName==='getUserTotalDebt'){expect(c.args[0]).toBe(12n);return c.args[1]===users[0]?100000001n:c.args[1]===users[1]?100000002n:999999999n;}
  if(c.functionName==='getUserSuppliedAssets'){expect(c.args[0]).toBe(7n);return 100n;}
  if(c.functionName==='getUserReserveStatus')return[c.args[1]!==users[2],false];
  throw Error('Unexpected call');
 });
 const getBytecode=vi.fn(async()=>{throw Error('Archive state unavailable');});
 const client={getChainId:async()=>1,getBlockNumber:async()=>100n,getBlock:async()=>({timestamp:1000n}),getBytecode,getLogs:async(c:any)=>{expect(c.args).toEqual({reserveId:12n});return users.map(user=>({args:{user}}));},readContract,multicall:async({contracts}:any)=>Promise.all(contracts.map(async(c:any)=>({status:'success',result:await readContract({...c,blockNumber:100n})})))};
 const hintsRows=users.map(user=>({address:spoke,blockNumber:'0x64',topics:['0xef18174796a5d2f91d51dc5e907a4d7867bbd6e800f6225168e0453d581d0dcd',`0x${12n.toString(16).padStart(64,'0')}`,`0x${user.slice(2).padStart(64,'0')}`,`0x${user.slice(2).padStart(64,'0')}`],data:`0x${'0'.repeat(63)}1${'0'.repeat(63)}1`}));
 const hintsFetcher=(async()=>new Response(JSON.stringify({status:'1',result:hintsRows}))) as typeof fetch;

 const m={...market,protocol:'Aave v4',market:spoke,route:`${hub.toLowerCase()}/3:${hub.toLowerCase()}/6`,supplyAsset:{address:usde,name:'USDe',category:'Stablecoin' as const,intrinsicApr:0},borrowAsset:{address:usdt,name:'USDT',category:'Stablecoin' as const}};
 const result=await indexStrategyBorrowers(m,()=>{},new AbortController().signal,client as any,client as any,hintsFetcher);
 expect(result.decimals).toBe(6);expect(result.candidates.map(c=>c.address)).toEqual([users[1],users[0]]);
 expect(readContract.mock.calls.some(([c])=>c.functionName==='decimals')).toBe(false);expect(getBytecode).not.toHaveBeenCalled();
 const partialFetcher=(async()=>new Response(JSON.stringify({status:'1',result:hintsRows.slice(0,2)}))) as typeof fetch;
 const recovered=await indexStrategyBorrowers(m,()=>{},new AbortController().signal,client as any,client as any,partialFetcher);
 expect(recovered.candidates).toEqual(result.candidates); // RPC history fills the incomplete hints before ranking.
 for(const patch of [{address:usde},{blockNumber:'0x65'},{topics:[]},{data:'0x'}]){
  const invalid=(async()=>new Response(JSON.stringify({status:'1',result:[{...hintsRows[0],...patch}]}))) as typeof fetch;
  await expect(v4BorrowerHints(spoke,12n,100n,new AbortController().signal,invalid)).rejects.toThrow();
 }

 const original=readContract.getMockImplementation()!;
 for(const patch of [{underlying:usde},{hub:usde},{assetId:9},{decimals:37}]){
  readContract.mockImplementation(async(c:any)=>c.functionName==='getReserve'&&c.args[0]===12n?{...(await original(c) as Record<string,unknown>),...patch}:original(c));
  await expect(indexStrategyBorrowers(m,()=>{},new AbortController().signal,client as any,client as any,hintsFetcher)).rejects.toThrow();
 }
 readContract.mockImplementation(async(c:any)=>c.functionName==='getSpokeDrawnShares'?4n:original(c));
 await expect(indexStrategyBorrowers(m,()=>{},new AbortController().signal,client as any,client as any,hintsFetcher)).rejects.toThrow('shares do not reconcile');
});

it('does not split and amplify a rate-limited history request',async()=>{
 const getLogs=vi.fn(async()=>{throw Error('429 request rate limit');});
 await expect(borrowerLogs({getLogs} as any,candidates[0].address as any,{},100000n,undefined,()=>{},new AbortController().signal,0n)).rejects.toThrow('rate limit');
 expect(getLogs).toHaveBeenCalledTimes(1);
});
it('keeps the address of every borrower it shows, also of one that could not be analysed',async()=>{
 const recordSeen=vi.fn(async()=>{}),service=createStrategyBorrowerService({index:async()=>({block:1n,checkedAt:'2026-11-29T10:00:00.000Z',decimals:6,candidates:candidates.slice(0,2)}),analyse:async(_m,c)=>{if(c.address===candidates[0].address)throw Error('unread');return snapshot(.1,'2026-11-29T10:00:00.000Z',c.address)},history:{recordSeen}});
 await ready(service,service.register(market));
 expect(recordSeen).toHaveBeenCalledWith(candidates.slice(0,2).map(c=>c.address),'borrowers');
});
