import { expect, it, vi } from 'vitest';
import { createStrategyBorrowerService, borrowerIndexFailure, strategyIntrinsicQuotes } from '../server/strategy-borrowers';
import { rankBorrowers, borrowerLogs, indexStrategyBorrowers } from '../server/strategy-borrower-index';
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
  if(c.functionName==='balanceOf'){expect(c.address).not.toBe(zero);return c.address===col?100n:c.args[0]===users[2]?20n:10n;}
  throw Error('unexpected call');
 });
 const client={getChainId:async()=>1,getBlockNumber:async()=>100n,getBlock:async()=>({timestamp:1000n}),getBytecode:async()=> '0x1234',getLogs:async()=>users.map(u=>({args:{onBehalfOf:u}})),readContract,multicall:async({contracts}:any)=>Promise.all(contracts.map(async(c:any)=>({status:'success',result:await readContract(c)})))};
 const result=await indexStrategyBorrowers({...market,protocol:'Aave v3',market:pool,modelledMode:{id:3,label:'Stablecoins',ltv:.9,lltv:.95}},()=>{},new AbortController().signal,client as any);
 expect(result.candidates.map(c=>c.address)).toEqual([users[2],users[0]]);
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
