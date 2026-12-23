import { expect, it } from 'vitest';
import { applyProtocolUsdPrices, applyWalletUsdPrices, applyMerklUsdPrices, type UsdPriceReader } from '../server/usd-valuation';
import { positionMonthlyInterest } from '../src/monthly-interest';
import type { ProtocolResult, WalletBalances } from '../src/types';
import { merklExample } from '../src/merkl-example';
const usde='0x1111111111111111111111111111111111111111',usdc='0x2222222222222222222222222222222222222222';
const provenance={kind:'chainlink' as const,network:'ethereum' as const,address:usde,description:'TEST / USD',blockNumber:'123',updatedAt:'2026-12-12T08:12:00Z',status:'ok' as const};
const read:UsdPriceReader=async()=>new Map([[usde,{priceUsd:.99975723,source:provenance}],[usdc,{priceUsd:.9998717,source:provenance}]]);
const protocol:ProtocolResult={id:'aave-v4',name:'Aave v4',status:'ok',coverage:'test',positions:[{id:'position',label:'USDe / USDC',suppliedUsd:88309.16,debtUsd:78405.57,healthFactor:1.05,risk:'high',notes:[],assets:[
 {symbol:'USDe',address:usde,supplied:88378.1,borrowed:0,priceUsd:.99922,collateral:true,liquidationThreshold:.93,liquidationPriceUsd:.95,supplyRate:{apr:.0525,note:'Test income',estimated:true}},
 {symbol:'USDC',address:usdc,supplied:0,borrowed:78414.9,priceUsd:.99988065,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,borrowRate:{apr:.0454,note:'Test cost',estimated:true}},
]}]};
it('revalues supplied, borrowed and monthly income with the same prices, preserving protocol risk and source snapshots',async()=>{
 const snapshot=structuredClone(protocol);
 const [priced]=await applyProtocolUsdPrices([protocol],'base',undefined,read),p=priced.positions[0];
 expect(p.suppliedUsd).toBeCloseTo(88378.1*.99975723,8);expect(p.debtUsd).toBeCloseTo(78414.9*.9998717,8);
 expect(p).toMatchObject({healthFactor:1.05,risk:'high',protocolDebtUsd:78405.57});
 expect(p.assets[0]).toMatchObject({protocolPriceUsd:.99922,liquidationPriceUsd:.95,usdPriceSource:{network:'ethereum'}});
 expect(positionMonthlyInterest(p).earnedUsd).toBeCloseTo(p.suppliedUsd!*.0525/12,8);
 expect(positionMonthlyInterest(p).paidUsd).toBeCloseTo(p.debtUsd!*.0454/12,8);
 expect(protocol).toEqual(snapshot);
 expect((await applyProtocolUsdPrices([priced],'base',undefined,read))[0]).toEqual(priced);
});
it('retains known holdings but excludes configured prices that cannot be verified',async()=>{
 const missing:UsdPriceReader=async()=>new Map([[usde,{priceUsd:null,source:{...provenance,status:'unavailable'}}]]);
 const [p]=await applyProtocolUsdPrices([protocol],'ethereum',undefined,missing);
 expect(p.status).toBe('partial');expect(p.positions[0].suppliedUsd).toBeNull();expect(p.positions[0].debtUsd).toBe(78405.57);
 expect(p.positions[0].assets[0].supplied).toBe(88378.1);
 const wallet:WalletBalances={chain:'Ethereum',status:'ok',coverage:'test',pricedValueUsd:150,unpricedCount:0,tokens:[{symbol:'USDe',address:usde,balance:100,priceUsd:1,valueUsd:100},{symbol:'RECEIPT',address:usdc,balance:50,priceUsd:1,valueUsd:50,excludedReason:'Already in protocol'}]};
 const value=await applyWalletUsdPrices(wallet,'ethereum',undefined,read);expect(value.pricedValueUsd).toBeCloseTo(99.975723);expect(value.tokens[1].valueUsd).toBeCloseTo(49.993585);
 const unknown=await applyWalletUsdPrices(wallet,'ethereum',undefined,missing);expect(unknown.pricedValueUsd).toBeNull();expect(unknown.unpricedCount).toBe(1);
});
it('converts zero rewards and positive reward balances once without creating income or APR',async()=>{
 const rewards=structuredClone(merklExample);rewards.networks[0].rewards[0].address=usde;
 const valued=await applyMerklUsdPrices(rewards,read);
 expect(valued.networks[0].unclaimedUsd).toBeCloseTo(1.5*.99975723);
 expect(valued.networks[0].pendingUsd).toBeCloseTo(.2*.99975723);
 expect(valued.opportunities).toEqual(rewards.opportunities);
 expect(valued.networks[3]).toEqual(rewards.networks[3]);
});
it('turns the ETH prices of a lender that counts in ETH into USD, and never shows them as dollars',async()=>{
 const weth='0x3333333333333333333333333333333333333333',wsteth='0x4444444444444444444444444444444444444444';
 const market:ProtocolResult={id:'compound',name:'Compound',status:'ok',coverage:'test',positions:[{id:'weth',label:'WETH market',priceUnit:weth,suppliedUsd:2505.6,debtUsd:2106.2,healthFactor:1.106,risk:'lower',notes:[],assets:[
  {symbol:'WETH',address:weth,supplied:0,borrowed:2106.2,priceUsd:1,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null},
  {symbol:'wstETH',address:wsteth,supplied:2000,borrowed:0,priceUsd:1.2528,collateral:true,liquidationThreshold:.93,liquidationPriceUsd:1.1324}]}]};
 const quotes:UsdPriceReader=async()=>new Map([[weth,{priceUsd:1500,source:provenance}],[wsteth,{priceUsd:1880,source:provenance}]]);
 const [priced]=await applyProtocolUsdPrices([market],'ethereum',undefined,quotes),p=priced.positions[0];
 expect(p).toMatchObject({suppliedUsd:2000*1880,debtUsd:2106.2*1500,protocolDebtUsd:2106.2*1500,healthFactor:1.106});
 expect(p.assets[1]).toMatchObject({priceUsd:1880,protocolPriceUsd:1.2528*1500,liquidationPriceUsd:1.1324*1500});
 expect(p).not.toHaveProperty('priceUnit');
 expect((await applyProtocolUsdPrices([priced],'ethereum',undefined,quotes))[0]).toEqual(priced);
 const [unknown]=await applyProtocolUsdPrices([market],'ethereum',undefined,async()=>new Map());
 expect(unknown.positions[0]).toMatchObject({suppliedUsd:null,debtUsd:null,healthFactor:1.106});
 expect(unknown.positions[0].assets[1]).toMatchObject({priceUsd:null,liquidationPriceUsd:null});
});
