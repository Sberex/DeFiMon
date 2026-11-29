import { expect, it } from 'vitest';
import { netPositionSummary } from '../src/net-position';
import { example } from '../src/example';
const stable='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', savings='0x0b2b2b2076d95dda7817e785989fe353fe955ef9', other='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const asset=(address:string,supplied:number,borrowed:number)=>({address,symbol:'USDC',supplied,borrowed,priceUsd:1,collateral:true,liquidationThreshold:.8,liquidationPriceUsd:null});
function fixture(){const p=structuredClone(example);p.protocols=[{id:'aave-v3',name:'Aave v3',chain:'Ethereum',status:'ok',coverage:'',positions:[{id:'net-test',label:'Test',suppliedUsd:350,debtUsd:110,healthFactor:2,risk:'lower',notes:[],assets:[asset(stable,100,80),asset(savings,200,20),asset(other,50,10)]}]}];p.wallets=[{chain:'Ethereum',status:'ok',coverage:'',pricedValueUsd:500,unpricedCount:0,tokens:[{address:stable,symbol:'USDC',balance:500,priceUsd:1,valueUsd:500}]}];return p;}
it('applies all six signs using contract classification and displays wallet assets without adding them',()=>{
 const s=netPositionSummary(fixture());expect(s.netUsd).toBe(160);expect(s.incomplete).toBe(false);
 expect(s.rows.find(r=>r.address===stable)).toMatchObject({category:'Stablecoin',walletUsd:500,contributionUsd:20});
 expect(s.rows.find(r=>r.address===savings)).toMatchObject({category:'Savings stablecoin',contributionUsd:180});
 expect(s.rows.find(r=>r.address===other)).toMatchObject({category:'Other',contributionUsd:-40});
});
it('does not match by symbol or copy classifications across chains; aggregates separate supplied positions once',()=>{
 const p=fixture();p.protocols[0].positions.push({...structuredClone(p.protocols[0].positions[0]),id:'second',assets:[asset(stable,10,0)]});
 p.protocols.push({...structuredClone(p.protocols[0]),chain:'Base',positions:[{...p.protocols[0].positions[0],assets:[asset(stable,5,0)]}]});
 const s=netPositionSummary(p);expect(s.netUsd).toBe(165);expect(s.rows.find(r=>r.address===stable&&r.chain==='Base')?.category).toBe('Other');
});
it('retains unpriced balances as unknown and marks incomplete protocol discovery without inventing zero prices',()=>{
 const p=fixture();p.protocols[0].positions[0].assets[0].priceUsd=null as any;
 const s=netPositionSummary(p);expect(s.incomplete).toBe(true);expect(s.netUsd).toBe(140);expect(s.rows.find(r=>r.address===stable)).toMatchObject({unpricedSupplied:1,unpricedBorrowed:1});
 p.protocols[0].status='error';expect(netPositionSummary(p).incomplete).toBe(true);
});
it('classifies native Arc USDC through its configured contract and excludes duplicate receipts',()=>{
 const p=fixture();p.protocols=[];p.wallets=[{chain:'Arc',status:'ok',coverage:'',pricedValueUsd:10,unpricedCount:0,tokens:[{address:'native',symbol:'USDC',balance:10,valueUsd:10,priceUsd:1},{address:'0x3600000000000000000000000000000000000000',symbol:'USDC',balance:10,valueUsd:10,priceUsd:1},{address:other,symbol:'receipt',balance:100,valueUsd:100,priceUsd:1,excludedReason:'Already in lending balances'}]}];
 const s=netPositionSummary(p);expect(s.netUsd).toBe(0);expect(s.rows).toHaveLength(1);expect(s.rows[0]).toMatchObject({category:'Stablecoin',walletUsd:10});
});
