import { beforeEach, expect, it, vi } from 'vitest';
import type { ChainClient } from '../server/rpc';
import { LIDO_LEND as d } from '../server/deployments/lido-lend';
const mocks=vi.hoisted(()=>({market:vi.fn(),rates:vi.fn(),prices:vi.fn()}));
vi.mock('../server/lido-lend',async original=>({...await original<typeof import('../server/lido-lend')>(),verifiedLidoLendMarket:mocks.market}));
vi.mock('../server/morpho-rates',()=>({accruedMorphoMarket:()=>mocks.market(),createMorphoRates:()=>({market:mocks.rates})}));
vi.mock('../server/wallet-prices',()=>({walletPrices:mocks.prices}));
// Exchanges pay what the price list says.
vi.mock('../server/collateral-sale',()=>({sellOnExchanges:async(_c:unknown,_n:unknown,_h:unknown,_t:string,coins:number)=>coins*2500}));
import {readLidoLend} from '../server/adapters/lido-lend';
import {readLidoLendMarkets} from '../server/market-lido-lend';
import {protocolMonthlyInterest} from '../src/monthly-interest';
import {positionLinks} from '../src/position-links';
import {recommendationPositions} from '../src/recommendations';
import {indexStrategyBorrowers} from '../server/strategy-borrower-index';
import {borrowerProtocolId} from '../src/strategy-borrowers';
import {overviewProtocols} from '../src/risk-assessment';
import {networks} from '../server/networks';
import {applyLidoRates} from '../server/lido-rates';
const e=10n**18n, wallet='0x1111111111111111111111111111111111111111';
const state={totalSupplyAssets:1000n*e,totalSupplyShares:1000n*e*1000000n,totalBorrowAssets:800n*e,totalBorrowShares:800n*e*1000000n,lastUpdate:123n,fee:e/10n};
const params={loanToken:d.loan,collateralToken:d.collateral,oracle:d.oracle,irm:d.irm,lltv:d.lltv};
function fixture(options:{empty?:boolean;directSupply?:boolean;vault?:boolean;failLoan?:boolean;failVault?:boolean;failOracle?:boolean;failActivation?:boolean;frozen?:boolean;mature?:boolean}={}){
 return {getBlock:vi.fn(async()=>({timestamp:options.mature?3000n:1000n})),readContract:vi.fn(async({address,functionName,blockNumber}:any)=>{
  expect(blockNumber).toBe(123n);
  if(address.toLowerCase()===d.vault.toLowerCase()){
   if(options.failVault)throw Error('secret-key');
   if(functionName==='balanceOf')return options.vault?50n*e:0n;
   if(functionName==='asset')return d.loan;
   if(functionName==='marketId')return d.id;
   if(functionName==='convertToAssets')return 55n*e;
  }
  if(functionName==='position'){if(options.failLoan)throw Error('secret-key');return {supplyShares:options.directSupply?10n*e*1000000n:0n,borrowShares:options.empty?0n:80n*e*1000000n,collateral:options.empty?0n:100n*e};}
  if(functionName==='positionOf')return {active:options.empty?0n:100n*e,activating:options.empty?0n:20n*e,dust:options.empty?0n:5n*e,unlockTime:2000n,debtAssets:options.empty?0n:80n*e,banned:false,isNextToSettle:false};
  if(functionName==='price'){if(options.failOracle)throw Error('secret-key');return 125n*10n**34n;}
  if(functionName==='isFrozen'){if(options.failActivation)throw Error('secret-key');return options.frozen??false;}
  if(functionName==='collateralActivationConfig')return {maxGuardiansQuorumDelay:100};
  if(functionName==='getQuorumFrontier')return 2500;
  throw Error(functionName);
 })} as unknown as ChainClient;
}
beforeEach(()=>{
 vi.clearAllMocks();
 mocks.market.mockResolvedValue({params,state});
 mocks.rates.mockResolvedValue({supplyRate:{apr:.05,note:'Morpho supply'},borrowRate:{apr:.1,note:'Morpho borrow'}});
 mocks.prices.mockResolvedValue(new Map([[d.loan.toLowerCase(),2000],[d.collateral.toLowerCase(),2500]]));
});
it('counts every collateral bucket once and uses all deposited collateral for health and liquidation',async()=>{
 const r=await readLidoLend(fixture(),wallet,123n);
 expect(r).toMatchObject({id:'lido-lend',status:'ok',balanceDiscoveryComplete:true});
 expect(r.positions).toHaveLength(1);
 const p=r.positions[0];
 expect(p.assets[1]).toMatchObject({supplied:125,collateralSupplied:100,liquidationThreshold:.98});
 expect(p.suppliedUsd).toBe(312500);expect(p.debtUsd).toBe(160000);
 expect(p.healthFactor).toBeCloseTo(125*1.25*.98/80);
 expect(p.forcedSale).toMatchObject({closes:'all'});expect(p.forcedSale!.penalty).toBeCloseTo(.00604,4);
 expect(p.liquidationQuote?.threshold).toBeCloseTo(80/125/.98);
 expect(p.assets[1].liquidationPriceUsd).toBeCloseTo(80/125/.98*2000);
 expect(protocolMonthlyInterest(r).paidUsd).toBeCloseTo(160000*.1/12);
 expect(positionLinks('lido-lend','Ethereum',p)[0].url).toBe(d.url);
});
it('matures activating collateral only when time and guardian eligibility permit, and excludes dust from capacity',async()=>{
 const eligible=await readLidoLend(fixture({mature:true}),wallet,123n);
 const frozen=await readLidoLend(fixture({mature:true,frozen:true}),wallet,123n);
 expect(eligible.positions[0].assets[1].collateralSupplied).toBe(120);
 expect(frozen.positions[0].assets[1].collateralSupplied).toBe(100);
 expect(eligible.positions[0].assets[1].supplied).toBe(125);
});
it('values vault shares in underlying WETH, marks receipts, and includes lending earnings once',async()=>{
 const r=await readLidoLend(fixture({empty:true,vault:true}),wallet,123n);
 expect(r.positions).toHaveLength(1);
 expect(r.positions[0]).toMatchObject({depositOnly:true,suppliedUsd:110000,debtUsd:0,receiptTokens:[d.vault]});
 expect(r.positions[0].assets[0]).toMatchObject({symbol:'WETH',supplied:55});
 expect(protocolMonthlyInterest(r).earnedUsd).toBeCloseTo(110000*.05/12);
 expect(recommendationPositions([r])[0]).toMatchObject({deposit:true,protocol:'Lido Lend'});
});
it('counts a deposit in a full market with what its collateral pays back, for direct lenders and the vault',async()=>{
 const full={...state,totalBorrowAssets:1000n*e-1n,totalBorrowShares:1000n*e*1000000n};mocks.market.mockResolvedValue({params,state:full});
 // The contract holds wstETH worth about 200 of the 1,000 WETH owed. Nothing is free.
 const read=async(held:bigint)=>{const c=fixture({empty:true,directSupply:true,vault:true}),inner=c.readContract as any;c.readContract=vi.fn(async(q:any)=>q.functionName==='balanceOf'&&q.address.toLowerCase()===d.collateral.toLowerCase()?held:inner(q)) as any;return (await readLidoLend(c,wallet,123n)).positions;};
 const failed=await read(160n*e);expect(failed).toHaveLength(2);
 for(const p of failed){const part=p.covered!.part!;expect(part).toBeGreaterThan(.19);expect(part).toBeLessThan(.201);expect(p.assets[0].supplied+p.assets[0].uncovered!).toBeCloseTo(p.covered!.claim,9);expect(p.suppliedUsd).toBeCloseTo(p.covered!.claim*part*2000,4);expect(p.assets[0].supplyRate!.apr).toBe(0);}
 for(const p of await read(900n*e))expect(p).not.toHaveProperty('covered');
});
it('keeps vault balances when loan discovery fails, and keeps loan balances when vault discovery fails',async()=>{
 const r=await readLidoLend(fixture({failLoan:true,vault:true}),wallet,123n);
 expect(r.balanceDiscoveryComplete).toBe(false);expect(r.positions[1].suppliedUsd).toBe(110000);expect(r.positions[0].suppliedUsd).toBeNull();
 const v=await readLidoLend(fixture({failVault:true}),wallet,123n);
 expect(v.positions[0].suppliedUsd).toBe(312500);expect(v.positions[1].receiptTokens).toEqual([d.vault]);
 expect(JSON.stringify([r,v])).not.toContain('secret-key');
});
it('does not fabricate health or prices during oracle, activation or USD source failures',async()=>{
 const oracle=await readLidoLend(fixture({failOracle:true}),wallet,123n);
 expect(oracle.status).toBe('partial');expect(oracle.balanceDiscoveryComplete).toBe(true);expect(oracle.positions[0].healthFactor).toBeNull();expect(oracle.positions[0].liquidationQuote).toBeUndefined();expect(oracle.positions[0].suppliedUsd).toBe(312500);
 // Activation only gates borrow capacity; health still counts every deposited token.
 const activation=await readLidoLend(fixture({failActivation:true}),wallet,123n);
 expect(activation.status).toBe('partial');expect(activation.positions[0].healthFactor).toBeCloseTo(125*1.25*.98/80);expect(activation.positions[0].assets[1].collateralSupplied).toBeUndefined();
 expect(overviewProtocols([activation])[0].positions).toHaveLength(1);
 mocks.prices.mockResolvedValue(new Map());
 const r=await readLidoLend(fixture(),wallet,123n);
 expect(r.positions[0].suppliedUsd).toBeNull();expect(r.positions[0].debtUsd).toBeNull();expect(r.positions[0].healthFactor).toBeGreaterThan(1);
});
it('keeps known empty wallets empty and never probes a deployment on another network',async()=>{
 expect((await readLidoLend(fixture({empty:true}),wallet,123n)).positions).toEqual([]);
 const c=fixture();await expect(readLidoLend(c,wallet,123n,'base')).rejects.toThrow('Ethereum only');expect(c.readContract).not.toHaveBeenCalled();
 expect(Object.entries(networks).filter(([,n])=>n.protocolIds.includes('lido-lend')).map(([n])=>n)).toEqual(['ethereum']);
});
it('adds intrinsic wstETH staking yield separately without adding staking yield to WETH vault deposits',async()=>{
 const r=await readLidoLend(fixture({vault:true}),wallet,123n);
 const [rated]=await applyLidoRates([r],'ethereum',async()=>({apr:.03,note:'Lido staking',source:{chain:'Ethereum',oracle:d.collateral,kind:'lido'}}));
 expect(rated.positions[0].assets[1].intrinsicSupplyRate?.apr).toBe(.03);
 expect(rated.positions[1].assets[0].intrinsicSupplyRate).toBeUndefined();
});
it('exposes the native core market and accrued liquidity through strategy discovery',async()=>{
 const t={id:'test',network:'ethereum' as const,supplied:d.collateral,borrowed:d.loan,supplies:[d.collateral.toLowerCase()],borrows:[d.loan.toLowerCase()],allSupplies:[],allBorrows:[],discovery:true};
 const markets=await readLidoLendMarkets(fixture(), 'ethereum',123n,[t],vi.fn());
 expect(markets).toHaveLength(1);expect(markets[0]).toMatchObject({protocol:'Lido Lend',supplyApr:0,borrowApr:.1,lltv:.98,url:d.url,liquidity:{amount:200,symbol:'WETH'}});
 expect(markets[0].marketTokens).toEqual({supplied:d.collateral.toLowerCase(),borrowed:d.loan.toLowerCase()});
});

it('includes direct core lending shares once as a deposit, independently of vault receipts',async()=>{
 const r=await readLidoLend(fixture({empty:true,directSupply:true}),wallet,123n);
 expect(r.positions).toHaveLength(1);expect(r.positions[0].depositOnly).toBe(true);
 expect(r.positions[0].assets[0].supplied).toBeCloseTo(10);
 expect(r.positions[0].receiptTokens).toBeUndefined();
 expect(recommendationPositions([r])[0].deposit).toBe(true);
});

it('ranks native Lido borrowers using its separate core and never queries the main Morpho catalog',async()=>{
 mocks.market.mockResolvedValue({params,state:{...state,totalBorrowShares:80n*e*1000000n,totalBorrowAssets:80n*e}});
 const c={getChainId:async()=>1,getBlockNumber:async()=>123n,getBlock:async()=>({timestamp:1000n}),readContract:async()=>18,multicall:vi.fn(async({contracts,blockNumber}:any)=>{expect(blockNumber).toBe(123n);expect(contracts[0].address).toBe(d.core);return [{status:'success',result:{borrowShares:80n*e*1000000n}}]})} as unknown as ChainClient;
 const m={protocol:'Lido Lend',network:'ethereum',market:d.id,supplyAsset:{address:d.collateral},borrowAsset:{address:d.loan}} as any;
 const result=await indexStrategyBorrowers(m,()=>{},new AbortController().signal,c,undefined,undefined,{hintsOnly:true,morphoMoreUsers:async()=>[wallet]});
 expect(result.candidates[0]).toMatchObject({account:wallet,positionId:`lido-lend-market-${d.id}`});
 expect(borrowerProtocolId('Lido Lend','ethereum')).toBe('lido-lend');
 expect(borrowerProtocolId('Lido Lend','base')).toBeUndefined();
});
