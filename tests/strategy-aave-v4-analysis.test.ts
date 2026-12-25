import {expect,it,vi} from 'vitest';
import {v4LendingFixture} from './fixtures/merkl-v4-lending';
import {rewards} from './fixtures/merkl-apr';
import {listed} from './fixtures/merkl-wallet';
import {strategyMarket} from './fixtures/strategies';
const state=vi.hoisted(()=>({protocol:null as any,rewards:null as any,list:[] as any[]}));
vi.mock('../server/rpc',()=>({makeClient:()=>({multicall:async()=>[]})}));
vi.mock('../server/adapters/aave-v4',()=>({readAaveV4:vi.fn(async()=>structuredClone(state.protocol))}));
vi.mock('../server/intrinsic-rates',()=>({applyIntrinsicRates:async(p:any)=>p}));
vi.mock('../server/pendle-collateral',()=>({applyPtCollateralRates:async(p:any)=>p}));
vi.mock('../server/lido-rates',()=>({applyLidoRates:async(p:any)=>p}));
vi.mock('../server/slisbnb-rates',()=>({applySlisBnbRates:async(p:any)=>p}));
vi.mock('../server/merkl-list',async load=>{const real=await load<typeof import('../server/merkl-list')>();return {...real,merklList:{lookup:(n:any,c:any)=>real.createMerklList({fetcher:(async()=>Response.json(state.list)) as any}).lookup(n,c)}};});
vi.mock('../server/merkl',()=>({readMerklRewards:async()=>state.rewards,unavailableMerkl:()=>null}));
import {analyseStrategyBorrower} from '../server/strategy-borrowers';
import {readAaveV4} from '../server/adapters/aave-v4';
it('verifies all Aave v4 exposures before matching rewards, then returns only the ranked position',async()=>{
 const f=v4LendingFixture(),position=f.p.protocols[0].positions[0];
 state.protocol=f.p.protocols[0];state.rewards=rewards();
 state.rewards.opportunities=[];state.list=[listed(f.campaign,.0525)];
 // A separate tokenized deposit/Spoke borrows USDe, reducing net supply by 25%.
 const other=structuredClone(position);other.id='another-spoke';other.marketAddress=f.raw.opportunity.tokens[0].address;
 other.assets=[{...position.assets[0],supplied:0,borrowed:2500,v4Reserves:[{...position.assets[0].v4Reserves![0],supplied:0,borrowed:2500}]}];
 state.protocol.positions.push(other);
 const market=strategyMarket({protocol:'Aave v4',market:position.marketAddress!,supplyAsset:{address:position.assets[0].address,name:'USDe',category:'Stablecoin',intrinsicApr:0},borrowAsset:{address:position.assets[1].address,name:'USDT',category:'Stablecoin'}});
 const index={block:123n,checkedAt:new Date().toISOString(),decimals:6,candidates:[]};
 const result=await analyseStrategyBorrower(market,{address:f.p.address,account:f.p.address,rawBorrowed:9000000000n},index,new AbortController().signal);
 expect(readAaveV4).toHaveBeenCalledWith(expect.anything(),f.p.address,123n,expect.objectContaining({coverage:expect.stringContaining('Ethereum:')}));
 expect(result.protocols[0].positions).toHaveLength(1);
 expect(result.protocols[0].positions[0].assets[0].merklSupplyRate?.apr).toBeCloseTo(.0525*.75);
 expect(result.protocols[0]).toMatchObject({status:'partial',balanceDiscoveryComplete:false});
});

it.each(['base','arc'] as const)('uses %s deployment when analysing its Aave v4 borrower',async network=>{
 const {aaveV4Deployment}=await import('../server/deployments/aave-v4');
 const f=v4LendingFixture(),p=f.p.protocols[0].positions[0];
 state.protocol=f.p.protocols[0];state.rewards=rewards();state.rewards.opportunities=[];
 const market=strategyMarket({network,protocol:'Aave v4',market:p.marketAddress!,supplyAsset:{address:p.assets[0].address,name:'USDe',category:'Stablecoin',intrinsicApr:0},borrowAsset:{address:p.assets[1].address,name:'USDT',category:'Stablecoin'}});
 await analyseStrategyBorrower(market,{address:f.p.address,account:f.p.address,rawBorrowed:9000000000n},{block:123n,checkedAt:new Date().toISOString(),decimals:6,candidates:[]},new AbortController().signal);
 expect(readAaveV4).toHaveBeenLastCalledWith(expect.anything(),f.p.address,123n,aaveV4Deployment(network));
});
