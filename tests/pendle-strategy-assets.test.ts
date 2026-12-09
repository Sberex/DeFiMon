import { expect,it } from 'vitest';
import { activePendlePtAssets, isPendlePtStrategyAsset, pendlePtStrategyAssets } from '../src/pendle-strategy-assets';
import { leveragedMarkets,groupedStrategyMarkets,validateStrategyQuery } from '../src/leveraged-strategies';
import { parseDiscoveryQuery, discoveryTargets } from '../server/market-discovery';
import { strategyMarket } from './fixtures/strategies';
const at=Date.parse('2030-01-01T00:00:00.000Z'),address='0x1111111111111111111111111111111111111111';
const pair=(chainId=1,expiry='2031-01-01T00:00:00.000Z')=>({chainId,pt:{address,symbol:'PT-TEST'},expiry});
const choices=pendlePtStrategyAssets({markets:[pair(),pair(8453)],pairs:[pair(),{...pair(1,new Date(at).toISOString()),pt:{address:'0x2222222222222222222222222222222222222222',symbol:'PT-EXPIRED'}}]});
it('deduplicates pairs and preserves chain/contract identity for identically named PT tokens',()=>{
 expect(choices).toHaveLength(3);expect(activePendlePtAssets(choices,at)).toHaveLength(2);
 expect(choices.every(isPendlePtStrategyAsset)).toBe(true);
 const same=activePendlePtAssets(choices,at);expect(same[0].id).not.toBe(same[1].id);expect(same.map(a=>a.label).join(' ')).toContain('Base');
 expect(JSON.stringify(choices)).not.toContain('impliedApy');
});
it('accepts only registered active PT Supply selections and targets the exact deployment chain',()=>{
 const selected=choices.find(a=>a.network==='ethereum'&&a.symbol==='PT-TEST')!,q={supply:selected.id,borrow:'USDC'};
 expect(validateStrategyQuery(q,choices,at)).toEqual(q);expect(parseDiscoveryQuery(q,choices)).toEqual(q);
 expect(discoveryTargets(q,'ethereum',choices)[0].supplies).toEqual([address]);expect(discoveryTargets(q,'base',choices)).toEqual([]);
 for(const invalid of [{supply:address,borrow:'USDC'},{supply:selected.id.replace(':1:',':56:'),borrow:'USDC'},{supply:null,borrow:selected.id},{supply:choices.find(a=>a.symbol==='PT-EXPIRED')!.id,borrow:'USDC'}])expect(()=>validateStrategyQuery(invalid,choices,at)).toThrow();
 expect(()=>parseDiscoveryQuery({supply:null,borrow:selected.id},choices)).toThrow();
});
it('models verified PT intrinsic APR, retains registry PT rows when grouping, and excludes expired or unpriced-yield PTs',()=>{
 const selected=choices.find(a=>a.network==='ethereum'&&a.symbol==='PT-TEST')!;
 const m=strategyMarket({supplyApr:.02,totalSupplyApr:.12,supplyAsset:{address,name:'PT-TEST',category:'Other',intrinsicApr:.1,pendlePt:{id:selected.id,expiry:selected.expiry,chainId:1}}});
 expect(leveragedMarkets([m],choices,at)[0].modelledApr).toBeCloseTo((.12-.04*.86/1.02)/(1-.86/1.02));
 expect(groupedStrategyMarkets([m],choices,at)[0].markets).toHaveLength(1);
 expect(leveragedMarkets([m],choices,Date.parse(selected.expiry))).toEqual([]);
 for(const asset of [{...m.supplyAsset,intrinsicApr:null},{...m.supplyAsset,address:'0x3333333333333333333333333333333333333333'},{...m.supplyAsset,pendlePt:{...m.supplyAsset.pendlePt!,chainId:56}}])expect(leveragedMarkets([{...m,supplyAsset:asset}],choices,at)).toEqual([]);
 expect(leveragedMarkets([m],[],at)).toEqual([]);
});
