import{expect,it}from'vitest';
import{aggregateBorrowers,marketKey,routeKey}from'../scripts/analyse-savings-borrowers';
import{strategyMarket}from'./fixtures/strategies';
const a='0x1111111111111111111111111111111111111111',b='0x2222222222222222222222222222222222222222';
const row=(address:string,rawBorrowed:string,account=address,positionId?:string)=>({address,account,rawBorrowed,positionId});
const route=(market:any,candidates:any[],price?:number)=>({market,ranking:{decimals:6,candidates},price});
it('does not multiply the same account debt across collateral routes',()=>{
 const m=strategyMarket({protocol:'Euler'}),r=[row(a,'9000000',a,'euler-a')];
 const other={...m,supplyAsset:{...m.supplyAsset,address:b},route:b};
 const ranked=aggregateBorrowers([route(m,r),route(other,r)]);expect(ranked).toHaveLength(1);expect(ranked[0]).toMatchObject({address:a,score:9,claims:1});
});
it('aggregates multiple Fluid positions by owner and selects distinct owners',()=>{
 const m=strategyMarket({protocol:'Fluid'});const ranked=aggregateBorrowers([route(m,[row(a,'6000000',a,'fluid-nft-1'),row(a,'6000000',a,'fluid-nft-2'),row(b,'10000000',b,'fluid-nft-3')])]);
 expect(ranked.map(r=>r.address)).toEqual([a,b]);expect(ranked[0].score).toBe(12);
});
it('compares multi-token debt by observed USD prices, refusing unknown conversion or conflicting duplicate debt',()=>{
 const m=strategyMarket({protocol:'Aave v3'}),m2={...m,borrowAsset:{...m.borrowAsset!,address:b}};
 const routes=[route(m,[row(a,'9000000')],1),route(m2,[row(b,'1000000')],20)];
 expect(aggregateBorrowers(routes)[0].address).toBe(b);
 expect(()=>aggregateBorrowers([{...routes[0],price:undefined},routes[1]])).toThrow('verified USD');
 expect(()=>aggregateBorrowers([route(m,[row(a,'9000000')]),route(m,[row(a,'8000000')])])).toThrow('differs');
});
it('deduplicates shared Spark/Morpho markets and differentiates chains and debt reserve routes',()=>{
 const m=strategyMarket(),spark={...m,protocol:'Spark'};expect(marketKey(m)).toBe(marketKey(spark));expect(routeKey(m)).toBe(routeKey(spark));expect(marketKey({...m,network:'base'})).not.toBe(marketKey(m));
 const v4={...m,protocol:'Aave v4',route:`${a}/0:${b}/0`},v42={...v4,route:`${a}/1:${b}/1`};
 const ranked=aggregateBorrowers([route(v4,[row(a,'4000000')]),route(v42,[row(a,'5000000')])]);expect(ranked[0].score).toBe(9);expect(ranked[0].claims).toBe(2);
});

it('counts Fluid native debt once across smart-debt token routes and orders close raw amounts exactly',()=>{
 const m=strategyMarket({protocol:'Fluid'}),m2={...m,borrowAsset:{...m.borrowAsset!,address:b}};
 const candidates=[row(a,'900719925474099300',a,'fluid-nft-1'),row(b,'900719925474099301',b,'fluid-nft-2')];
 const ranked=aggregateBorrowers([route(m,candidates),route(m2,candidates)]);expect(ranked.map(x=>x.address)).toEqual([b,a]);expect(ranked[0].claims).toBe(1);expect(ranked[0].rawBorrowed).toBe('900719925474099301');
});
