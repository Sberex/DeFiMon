import{expect,it,vi}from'vitest';
import{savingsNativeMorphoDiscovery}from'../scripts/savings-native-morpho';
import type{ChainClient}from'../server/rpc';
const wallet='0x1111111111111111111111111111111111111111',id=`0x${'1'.repeat(64)}`as const,loan='0x2222222222222222222222222222222222222222',collateral='0x3333333333333333333333333333333333333333',oracle='0x4444444444444444444444444444444444444444';
function client(empty=false){const reads:any[]=[];return{reads,c:{multicall:async(q:any)=>{reads.push(q);return[{status:'success',result:{borrowShares:empty?0n:1n,supplyShares:0n,collateral:empty?0n:10n}}];},readContract:async(q:any)=>{reads.push(q);if(q.functionName==='idToMarketParams')return{loanToken:loan,collateralToken:collateral,oracle,irm:oracle,lltv:9n*10n**17n};if(q.functionName==='symbol')return q.address===loan?'USDC':'sUSD';if(q.functionName==='decimals')return q.address===loan?6:18;if(q.functionName==='price')return 11n*10n**23n;throw Error('unexpected read');}}as unknown as ChainClient};}
it('verifies known balances at the wallet block and derives an oracle USD mark only from an observed loan price',async()=>{
 const f=client(),prices=vi.fn(async()=>new Map([[loan,1]]));const r=await savingsNativeMorphoDiscovery(f.c,wallet,123n,'ethereum',{ids:[id],prices});
 expect(r.markets).toHaveLength(1);expect(r.markets[0].id).toBe(id);expect(r.markets[0].loan.priceUsd).toBe(1);expect(r.markets[0].collateral?.priceUsd).toBeCloseTo(1.1);
 expect(r.holdingsComplete).toBe(false);expect(r.warnings.join(' ')).toContain('Additional markets');expect(f.reads.every(q=>q.blockNumber===123n)).toBe(true);
});
it('retains unpriced known positions without inventing a stablecoin peg',async()=>{
 const f=client(),r=await savingsNativeMorphoDiscovery(f.c,wallet,123n,'ethereum',{ids:[id],prices:async()=>new Map()});expect(r.markets[0].loan.priceUsd).toBeNull();expect(r.markets[0].collateral?.priceUsd).toBeNull();
});
it('does not turn an empty known subset into a claim of complete empty wallet discovery',async()=>{
 const f=client(true),r=await savingsNativeMorphoDiscovery(f.c,wallet,123n,'ethereum',{ids:[id],prices:async()=>new Map()});expect(r.markets).toEqual([]);expect(r.holdingsComplete).toBe(false);expect(r.warnings.length).toBeGreaterThan(0);
});
