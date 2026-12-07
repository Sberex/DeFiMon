import {expect,it,vi} from 'vitest';
import type {ChainClient} from '../server/rpc';
import type {PendleMarket} from '../server/pendle';
import {mergePendleWallet} from '../server/pendle';
import {readPendleLp,readPendleHoldings} from '../server/pendle-lp';
import {pendleLpFactories} from '../server/pendle-lp-factories';
import {walletTokenInterest} from '../src/wallet-interest';
const addr=(n:number)=>`0x${String(n).padStart(40,'0')}` as `0x${string}`;
const wallet=addr(99),reward=addr(6),block=123n,time=1796650000,unit=10n**18n;
const m:PendleMarket={address:addr(1),chainId:143,pt:{address:addr(2),chainId:143,symbol:'PT-TEST',decimals:6},yt:{address:addr(3),chainId:143,symbol:'YT-TEST',decimals:6},sy:{address:addr(4),chainId:143,symbol:'SY-TEST',decimals:18},accountingAsset:{address:addr(5),chainId:143,symbol:'USDC',decimals:6,price:{usd:.99},priceUpdatedAt:new Date(time*1000).toISOString()},underlyingAsset:{address:addr(7),chainId:143,symbol:'TEST',decimals:18},expiry:'2027-01-14T00:00:00.000Z'};
function fixture(o:{balance?:bigint;badFactory?:boolean;badIdentity?:boolean;badExpiry?:boolean;noRewards?:boolean;claimFail?:boolean;zeroReward?:boolean;metadataFail?:boolean;priceFail?:boolean;timestampFail?:boolean;previewFail?:boolean}={}){
 const reads:any[]=[];
 const c={
  getBlock:vi.fn(async({blockNumber}:any)=>{expect(blockNumber).toBe(block);if(o.timestampFail)throw Error();return {timestamp:BigInt(time)};}),
  multicall:vi.fn(async(args:any)=>{expect(args.blockNumber).toBe(block);return args.contracts.map(()=>({status:'success',result:o.balance??25n*unit}));}),
  readContract:vi.fn(async(a:any)=>{reads.push(a);expect(a.blockNumber).toBe(block);
   switch(a.functionName){
    case 'factory':return o.badFactory?addr(123):pendleLpFactories.monad![0];
    case 'isValidMarket':return true;
    case 'readTokens':return [m.sy.address,o.badIdentity?addr(999):m.pt.address,m.yt.address];
    case 'readState':return {totalLp:100n*unit,totalSy:200n*unit,totalPt:100000000n,expiry:BigInt(Date.parse(m.expiry)/1000)};
    case 'expiry':return BigInt(Date.parse(m.expiry)/1000)+(o.badExpiry?1n:0n);
    case 'decimals':if(a.address===reward&&o.metadataFail)throw Error('private-provider-key');return [m.pt.address,m.accountingAsset.address].includes(a.address)?6:18;
    case 'assetInfo':return [0,m.accountingAsset.address,6];
    case 'exchangeRate':return 1200000n;
    case 'getTokensOut':return [m.underlyingAsset!.address];
    case 'previewRedeem':if(o.previewFail)throw Error();return a.args[1]*2n;
    case 'getPtToAssetRate':return 980000000000000000n;
    case 'getRewardTokens':return o.noRewards?[]:[reward];
    case 'symbol':return 'PENDLE';
    default:throw Error('Unexpected read '+a.functionName);
   }
  }),
  simulateContract:vi.fn(async(a:any)=>{expect(a).toMatchObject({functionName:'redeemRewards',args:[wallet],account:wallet,blockNumber:block});if(o.claimFail)throw Error('private-rpc-key');return {result:[o.zeroReward?0n:2n*unit]};}),
 };
 const prices=vi.fn(async(_c:any,n:any,b:any,ts:any)=>{expect(n).toBe('monad');expect(b).toBe(block);expect(ts).toEqual([{address:reward,decimals:18}]);return o.priceFail?new Map():new Map([[reward.toLowerCase(),.5]]);});
 return {c:c as unknown as ChainClient,reads,mocks:c,prices};
}
it('values mixed-decimal LP reserves, underlying redemption and simulated rewards at one block',async()=>{
 const f=fixture(),r=await readPendleLp(f.c,wallet,block,'monad',[m],f.prices),t=r.tokens[0],p=t.pendleLp!;
 expect(r.complete).toBe(true);expect(r.warnings).toEqual([]);expect(t.balance).toBe(25);
 expect(p.assets[0]).toMatchObject({address:m.underlyingAsset!.address,symbol:'TEST',balance:100,valueUsd:59.4});
 expect(p.assets[1].balance).toBe(25);expect(p.assets[1].valueUsd).toBeCloseTo(24.255);
 expect(p.rewards[0]).toMatchObject({address:reward,symbol:'PENDLE',balance:2,valueUsd:1});
 expect(p.capitalValueUsd).toBeCloseTo(83.655);expect(p.rewardsValueUsd).toBe(1);expect(t.valueUsd).toBeCloseTo(84.655);expect(p.valueComplete).toBe(true);
 expect(p.blockNumber).toBe(String(block));expect(f.mocks.simulateContract).toHaveBeenCalledOnce();
});
it('deduplicates generic LP tokens in wallet totals without adding forecast income',async()=>{
 const f=fixture(),r=await readPendleLp(f.c,wallet,block,'monad',[m],f.prices),t=r.tokens[0];
 const w=mergePendleWallet({chain:'Monad',status:'ok',coverage:'',tokens:[{...t,valueUsd:999}, {address:'native',symbol:'MON',balance:1,priceUsd:2,valueUsd:2}],pricedValueUsd:1001,unpricedCount:0},{tokens:r.tokens,coverage:{status:'ok',coverage:'',marketCount:1,blockNumber:String(block)}});
 expect(w.tokens.filter(a=>a.address===m.address)).toHaveLength(1);expect(w.pricedValueUsd).toBeCloseTo(86.655);expect(walletTokenInterest(t)).toEqual({earnedTokens:0,earnedUsd:0});
});
it('rejects unverified factories, token identities, expiry or excess LP shares without fabricating a value',async()=>{
 for(const o of [{badFactory:true},{badIdentity:true},{badExpiry:true},{balance:101n*unit}]){
  const f=fixture(o),r=await readPendleLp(f.c,wallet,block,'monad',[m],f.prices);expect(r.tokens[0].valueUsd).toBeNull();expect(r.tokens[0].balance).toBeNull();expect(r.warnings.length).toBeGreaterThan(0);expect(f.mocks.simulateContract).not.toHaveBeenCalled();
 }
});
it('preserves capital when reward claims, metadata or prices are unavailable; genuine zero rewards stay zero',async()=>{
 for(const o of [{claimFail:true},{metadataFail:true},{priceFail:true}]){
  const f=fixture(o),r=await readPendleLp(f.c,wallet,block,'monad',[m],f.prices),t=r.tokens[0];expect(t.valueUsd).toBeCloseTo(83.655);expect(t.pendleLp!.rewardsValueUsd).toBeNull();expect(t.pendleLp!.valueComplete).toBe(false);expect(JSON.stringify(r)).not.toMatch(/private-provider|private-rpc/);
 }
 const f=fixture({zeroReward:true,priceFail:true}),r=await readPendleLp(f.c,wallet,block,'monad',[m],f.prices);expect(r.tokens[0].pendleLp!.rewardsValueUsd).toBe(0);expect(r.tokens[0].pendleLp!.valueComplete).toBe(true);
});
it('keeps SY balances when underlying preview fails and does not assume a peg with stale USD prices',async()=>{
 const f=fixture({previewFail:true}),r=await readPendleLp(f.c,wallet,block,'monad',[m],f.prices);expect(r.tokens[0].pendleLp!.assets[0]).toMatchObject({symbol:'SY-TEST',balance:50});expect(r.tokens[0].valueUsd).toBeCloseTo(84.655);
 const stale={...m,accountingAsset:{...m.accountingAsset,priceUpdatedAt:'2020-01-01T00:00:00Z'}},s=await readPendleLp(f.c,wallet,block,'monad',[stale],f.prices);expect(s.tokens[0].valueUsd).toBeNull();expect(s.tokens[0].pendleLp!.rewardsValueUsd).toBe(1);
});
it('skips all reserve, reward and timestamp reads for zero balances',async()=>{
 const f=fixture({balance:0n}),r=await readPendleLp(f.c,wallet,block,'monad',[m],f.prices);expect(r).toEqual({tokens:[],complete:true,warnings:[]});expect(f.mocks.getBlock).not.toHaveBeenCalled();expect(f.mocks.readContract).not.toHaveBeenCalled();expect(f.prices).not.toHaveBeenCalled();
});
it('retries failed ownership rows and retains verified LP positions while marking incomplete discovery',async()=>{
 const f=fixture();f.mocks.multicall.mockImplementation(async(a:any)=>{expect(a.blockNumber).toBe(block);return a.contracts.map((c:any)=>c.address===m.address?{status:'success',result:25n*unit}:{status:'failure',error:Error()}) as any;});
 const r=await readPendleLp(f.c,wallet,block,'monad',[m,{...m,address:addr(8)}],f.prices);expect(r.complete).toBe(false);expect(r.tokens).toHaveLength(1);expect(r.tokens[0].valueUsd).toBeCloseTo(84.655);expect(f.mocks.multicall).toHaveBeenCalledTimes(2);
});

it('combines native LP discovery with PT/YT coverage and keeps failed LP discovery separate from verified PT balances',async()=>{
 const f=fixture();let failLp=false;
 f.mocks.multicall.mockImplementation(async(a:any)=>{if(a.contracts[0].address===m.address&&failLp)throw Error('private-rpc-key');return a.contracts.map((c:any)=>({status:'success',result:c.address===m.address?25n*unit:0n}));});
 const result=await readPendleHoldings(f.c,wallet,block,'monad',async()=>[m],f.prices);expect(result.tokens).toHaveLength(1);expect(result.tokens[0].pendleLp!.valueComplete).toBe(true);expect(result.coverage).toMatchObject({status:'ok',balanceDiscoveryComplete:true,lpBalanceDiscoveryComplete:true});
 failLp=true;const failed=await readPendleHoldings(f.c,wallet,block,'monad',async()=>[m],f.prices);expect(failed.tokens).toEqual([]);expect(failed.coverage).toMatchObject({status:'partial',balanceDiscoveryComplete:true,lpBalanceDiscoveryComplete:false});expect(failed.coverage.message).toContain('LP holdings are unknown');expect(JSON.stringify(failed)).not.toContain('private-rpc');
 const catalog=await readPendleHoldings(f.c,wallet,block,'monad',async()=>{throw Error('private-api-key');},f.prices);expect(catalog.coverage).toMatchObject({status:'error',lpBalanceDiscoveryComplete:false});expect(JSON.stringify(catalog)).not.toContain('private-api');
});
