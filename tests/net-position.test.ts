import { expect, it } from 'vitest';
import { netPositionSummary } from '../src/net-position';
import { example } from '../src/example';
import { hyperliquidFixture } from '../e2e/fixtures/hyperliquid';
const stable='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', savings='0x0b2b2b2076d95dda7817e785989fe353fe955ef9', other='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const asset=(address:string,supplied:number,borrowed:number)=>({address,symbol:'USDC',supplied,borrowed,priceUsd:1,collateral:true,liquidationThreshold:.8,liquidationPriceUsd:null});
function fixture(){const p=structuredClone(example);p.protocols=[{id:'aave-v3',name:'Aave v3',chain:'Ethereum',status:'ok',coverage:'',positions:[{id:'net-test',label:'Test',suppliedUsd:350,debtUsd:110,healthFactor:2,risk:'lower',notes:[],assets:[asset(stable,100,80),asset(savings,200,20),asset(other,50,10)]}]}];p.wallets=[{chain:'Ethereum',status:'ok',coverage:'',pricedValueUsd:500,unpricedCount:0,tokens:[{address:stable,symbol:'USDC',balance:500,priceUsd:1,valueUsd:500}]}];return p;}
it('applies all six signs using contract classification and includes wallet assets by classification',()=>{
 const s=netPositionSummary(fixture());expect(s.netUsd).toBe(660);expect(s.incomplete).toBe(false);
 expect(s.rows.find(r=>r.address===stable)).toMatchObject({category:'Stablecoin',walletUsd:500,contributionUsd:520});
 expect(s.rows.find(r=>r.address===savings)).toMatchObject({category:'Savings stablecoin',contributionUsd:180});
 expect(s.rows.find(r=>r.address===other)).toMatchObject({category:'Other',contributionUsd:-40});
});
it('does not match by symbol or copy classifications across chains; aggregates separate supplied positions once',()=>{
 const p=fixture();p.protocols[0].positions.push({...structuredClone(p.protocols[0].positions[0]),id:'second',assets:[asset(stable,10,0)]});
 p.protocols.push({...structuredClone(p.protocols[0]),chain:'Base',positions:[{...p.protocols[0].positions[0],assets:[asset(stable,5,0)]}]});
 const s=netPositionSummary(p);expect(s.netUsd).toBe(665);expect(s.rows.find(r=>r.address===stable&&r.chain==='Base')?.category).toBe('Other');
});
it('retains unpriced balances as unknown and marks incomplete protocol discovery without inventing zero prices',()=>{
 const p=fixture();p.protocols[0].positions[0].assets[0].priceUsd=null as any;
 const s=netPositionSummary(p);expect(s.incomplete).toBe(true);expect(s.netUsd).toBe(640);expect(s.rows.find(r=>r.address===stable)).toMatchObject({unpricedSupplied:1,unpricedBorrowed:1});
 p.protocols[0].status='error';expect(netPositionSummary(p).incomplete).toBe(true);
});
it('classifies native Arc USDC through its configured contract and excludes duplicate receipts',()=>{
 const p=fixture();p.protocols=[];p.wallets=[{chain:'Arc',status:'ok',coverage:'',pricedValueUsd:10,unpricedCount:0,tokens:[{address:'native',symbol:'USDC',balance:10,valueUsd:10,priceUsd:1},{address:'0x3600000000000000000000000000000000000000',symbol:'USDC',balance:10,valueUsd:10,priceUsd:1},{address:other,symbol:'receipt',balance:100,valueUsd:100,priceUsd:1,excludedReason:'Already in lending balances'}]}];
 const s=netPositionSummary(p);expect(s.netUsd).toBe(10);expect(s.rows).toHaveLength(1);expect(s.rows[0]).toMatchObject({category:'Stablecoin',walletUsd:10});
});

it('inherits PT and YT classification from the exact base token, not USDC accounting or symbol names',()=>{
 const p=fixture(),pt='0x7f47c3e6b2c00fc4eb4d5ae50d0ab0ab6888eb4d',rept='0xecfafdc7741323a945a163ed068b5a3c43483957',yt='0x5cffcc9ddef0fdcf395e2ea24ca5ed5a12032706';
 p.wallets=[];p.protocols[0].positions[0].assets=[{...asset(pt,100,0),symbol:'PT-USD3-17DEC2026'},{...asset(rept,200,0),symbol:'PT-reUSD-10DEC2026'},{...asset(yt,0,20),symbol:'YT-USD3'}];
 const bases=new Map([['Ethereum:'+pt,{chainId:1,address:'0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc',symbol:'USD3'}],['Ethereum:'+rept,{chainId:1,address:'0x5086bf358635b81d8c47c66d1c8b9e567db70c72',symbol:'reUSD'}],['Ethereum:'+yt,{chainId:1,address:'0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc',symbol:'USD3'}]]);
 const result=netPositionSummary(p,bases);expect(result.netUsd).toBe(280);expect(result.stablecoinLeverageUsd).toBe(280);
 expect(result.rows.every(r=>r.category==='Savings stablecoin')).toBe(true);expect(result.rows.find(r=>r.address===rept)).toMatchObject({group:'reUSD',inheritedFrom:'reUSD'});
 expect(netPositionSummary(p).rows.every(r=>r.classificationUnavailable)).toBe(true);expect(netPositionSummary(p).netUsd).toBe(0);expect(netPositionSummary(p).incomplete).toBe(true);
 const wrongChain=new Map([['Base:'+pt,bases.get('Ethereum:'+pt)!]]);expect(netPositionSummary(p,wrongChain).rows[0].classificationUnavailable).toBe(true);
});
it('calculates USD stablecoin leverage independently of Other supplies and borrowings',()=>{
 const p=fixture(),initial=netPositionSummary(p);expect(initial.stablecoinLeverageUsd).toBe(700);expect(initial.netUsd).toBe(660);
 p.protocols[0].positions[0].assets[2].borrowed=100;const changed=netPositionSummary(p);expect(changed.stablecoinLeverageUsd).toBe(700);expect(changed.netUsd).toBe(750);
});

it('adds wallet savings and subtracts wallet Other only from net position; marks unknown wallet values partial',()=>{
 const p=fixture();p.wallets![0].tokens.push({address:savings,symbol:'sUSDai',balance:70,priceUsd:1,valueUsd:70},{address:other,symbol:'WETH',balance:30,priceUsd:1,valueUsd:30});
 const s=netPositionSummary(p);expect(s.netUsd).toBe(700);expect(s.stablecoinLeverageUsd).toBe(770);expect(s.rows.find(r=>r.address===other)?.contributionUsd).toBe(-70);
 p.wallets![0].tokens[1].valueUsd=null;expect(netPositionSummary(p).incomplete).toBe(true);expect(netPositionSummary(p).stablecoinLeverageUsd).toBe(700);
});

it('counts only positions with entirely stable collateral, excluding wallets, mixed collateral and pure deposits',()=>{
 const p=fixture(),mixed=p.protocols[0].positions[0];
 const stablePosition={...structuredClone(mixed),id:'stable-only',assets:[asset(savings,200,0),asset(stable,0,80),{...asset(other,40,0),collateral:false}]};
 const deposit={...structuredClone(mixed),id:'deposit',assets:[{...asset(stable,500,0),collateral:false}]};
 p.protocols[0].positions.push(stablePosition,deposit);const s=netPositionSummary(p);expect(s.netLbsUsd).toBe(120);expect(s.netLbsIncomplete).toBe(false);
 stablePosition.assets[2].collateral=true;expect(netPositionSummary(p).netLbsUsd).toBe(0);
});
it('uses Pendle base classification for LBS collateral and keeps unknown classifications and prices partial',()=>{
 const p=fixture(),pt='0x7f47c3e6b2c00fc4eb4d5ae50d0ab0ab6888eb4d';p.protocols[0].positions[0].assets=[{...asset(pt,300,0),symbol:'PT-USD3-17DEC2026'},asset(stable,0,80)];
 expect(netPositionSummary(p).netLbsIncomplete).toBe(true);expect(netPositionSummary(p).netLbsUsd).toBe(0);
 const bases=new Map([['Ethereum:'+pt,{chainId:1,address:'0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc',symbol:'USD3'}]]);
 expect(netPositionSummary(p,bases)).toMatchObject({netLbsUsd:220,netLbsIncomplete:false});
 p.protocols[0].positions[0].assets[1].priceUsd=null as any;expect(netPositionSummary(p,bases)).toMatchObject({netLbsUsd:300,netLbsIncomplete:true});
});

it('sums the Wallet overview NPL for eligible positions once with protocol, intrinsic and Merkl rates',()=>{
 const p=fixture();p.protocols[0].positions.push({...structuredClone(p.protocols[0].positions[0]),id:'eligible',assets:[{...asset(savings,1000,0),supplyRate:{apr:.12,note:''},intrinsicSupplyRate:{apr:.06,note:'',source:{chain:'Ethereum',oracle:'',kind:'erc4626'}},merklSupplyRate:{apr:.03,note:''}},{...asset(stable,0,400),borrowRate:{apr:.06,note:''},merklBorrowRate:{apr:.01,note:''}},{...asset(other,100,0),collateral:false,supplyRate:{apr:.12,note:''}}] as any});
 const s=netPositionSummary(p);expect(s.netLbsUsd).toBe(600);expect(s.monthlyLbsNplUsd).toBeCloseTo(16.8333333333);expect(s.lbsApr).toBeCloseTo(s.monthlyLbsNplUsd!*12/600);expect(s.monthlyLbsIncomplete).toBe(false);
});
it('preserves negative LBS returns and does not replace missing borrowing costs or a zero denominator with zero APR',()=>{
 const p=fixture();p.protocols[0].positions[0].assets=[{...asset(savings,100,0),supplyRate:{apr:0,note:''}},{...asset(stable,0,80),borrowRate:{apr:.12,note:''}}] as any;
 expect(netPositionSummary(p).monthlyLbsNplUsd).toBeCloseTo(-.8);expect(netPositionSummary(p).lbsApr).toBeCloseTo(-.48);
 p.protocols[0].positions[0].assets[1].borrowRate=undefined;expect(netPositionSummary(p)).toMatchObject({monthlyLbsNplUsd:null,lbsApr:null,monthlyLbsIncomplete:true});
 p.protocols[0].positions[0].assets[1].borrowed=0;p.protocols[0].positions[0].assets[0].supplied=0;expect(netPositionSummary(p)).toMatchObject({monthlyLbsNplUsd:0,lbsApr:null});
});
it('counts coins, loans and staked HYPE on Hyperliquid like a chain of its own, but no open trades or vaults',()=>{
 const p={...structuredClone(example),protocols:[],wallets:[],networks:[],hyperliquid:structuredClone(hyperliquidFixture)};
 const s=netPositionSummary(p),row=(symbol:string)=>s.rows.find(r=>r.symbol===symbol)!;
 expect(s.rows.every(r=>r.chain==='Hyperliquid')).toBe(true);
 // USDC: 10,600 in coins and 14,400 in the trading account, less a loan of 1,500.
 expect(row('USDC')).toMatchObject({category:'Stablecoin',group:'USDC',walletUsd:25_000,borrowedUsd:1_500,contributionUsd:23_500});
 expect(row('HYPE')).toMatchObject({category:'Other',suppliedUsd:14_000,contributionUsd:-14_000,locations:['Hyperliquid · Lending','Hyperliquid · Staked HYPE']});
 expect(row('UBTC')).toMatchObject({category:'Other',walletUsd:12_000});
 expect(s.stablecoinLeverageUsd).toBe(23_500);expect(s.netLbsUsd).toBe(0);expect(s.incomplete).toBe(false);
 // In portfolio margin the balances hold the loans already: a negative balance is what is owed.
 const account=p.hyperliquid.accounts[0]!;account.mode='portfolio-margin';account.balances[0]={symbol:'USDC',evmAddress:null,amount:-1_500,valueUsdc:-1_500};
 expect(netPositionSummary(p).rows.find(r=>r.symbol==='USDC')).toMatchObject({walletUsd:14_400,borrowedUsd:1_500});
 p.hyperliquid.usdcUsd=null;const unknown=netPositionSummary(p);expect(unknown.incomplete).toBe(true);expect(unknown.rows.find(r=>r.symbol==='USDC')).toMatchObject({walletUsd:0,unpricedWallet:1,unpricedBorrowed:1});
});
