import {expect,it} from 'vitest';
import {readMerklApr,parseMerklOpportunity,resolveMerklRules} from '../server/merkl-apr';
import {verifyAaveV3Rules} from '../server/aave-merkl-rules';
import {applyMerklApr} from '../src/merkl-rates';
import {supplyApr,borrowApr,positionMonthlyInterest} from '../src/monthly-interest';
import {plasmaMerklFixture,plasmaTokens as t} from './fixtures/merkl-v3-plasma';
async function fixture(){const f=plasmaMerklFixture();const rewards={address:f.p.address,status:'ok' as const,updatedAt:new Date().toISOString(),networks:[],...await readMerklApr(f.p.address as `0x${string}`,f.fetcher,()=>f.client)};return {...f,rewards};}
it('verifies native Plasma receipts and includes both the USDe supply incentive and USDT0 borrow rebate exactly once',async()=>{
 const {p,rewards}=await fixture();expect(rewards.aprStatus).toBe('ok');
 const result=applyMerklApr(p,rewards),position=result.portfolio.protocols[0].positions[0],[usde,usdt]=position.assets;
 expect(result.matches).toHaveLength(2);
 expect(supplyApr(usde.supplyRate,undefined,usde.merklSupplyRate)).toBeCloseTo(.0525);
 expect(borrowApr(usdt.borrowRate,usdt.merklBorrowRate)).toBeCloseTo(.0464-.00830172048376129);
 expect(positionMonthlyInterest(position).nplUsd!-positionMonthlyInterest(p.protocols[0].positions[0]).nplUsd!).toBeCloseTo((10000*.0475+9000*.00830172048376129)/12);
 expect(applyMerklApr(result.portfolio,rewards).portfolio).toEqual(result.portfolio);
});
it.each(['high-hf','no-debt','usde-debt','unknown-hf','wrong-pool','partial'])('withholds the conditional supply campaign for %s',async change=>{
 const {p,rewards}=await fixture(),protocol=p.protocols[0],pos=protocol.positions[0];
 if(change==='high-hf')pos.healthFactor=2.01;
 if(change==='no-debt'){pos.debtUsd=0;pos.assets[1].borrowed=0;}
 if(change==='usde-debt'){pos.assets[0].borrowed=1;pos.assets[0].aaveVariableBorrowed=1;}
 if(change==='unknown-hf')pos.healthFactor=null;
 if(change==='wrong-pool')pos.marketAddress=t.ausde;
 if(change==='partial')protocol.status='partial';
 expect(applyMerklApr(p,rewards).portfolio.protocols[0].positions[0].assets[0].merklSupplyRate).toBeUndefined();
});
it('subtracts qualifying USDT0 and GHO supplies from borrowing and accepts health factor exactly 2',async()=>{
 const {p,rewards}=await fixture(),pos=p.protocols[0].positions[0];pos.healthFactor=2;pos.assets[1].supplied=2000;
 pos.assets.push({...pos.assets[1],address:t.gho,symbol:'GHO',supplied:1000,borrowed:0});
 const assets=applyMerklApr(p,rewards).portfolio.protocols[0].positions[0].assets;
 expect(assets[0].merklSupplyRate?.apr).toBe(.0475);
 expect(assets[1].merklBorrowRate?.apr).toBeCloseTo(.00830172048376129*2/3);
 pos.assets[2].priceUsd=null;
 expect(applyMerklApr(p,rewards).portfolio.protocols[0].positions[0].assets[1].merklBorrowRate).toBeUndefined();
});
it.each(['hook','hook-chain','hook-protocol','pool','score','whitelist'])('rejects unsupported or restricted campaign eligibility: %s',change=>{
 const f=plasmaMerklFixture(),params=f.supplyDetail.campaigns[0].params;
 if(change==='hook')params.hooks.push({hookType:999});
 if(change==='hook-chain')params.hooks[0].chainId=1;
 if(change==='hook-protocol')params.hooks[1].protocol=1;
 if(change==='pool')params.hooks[0].targetBytesLike='not-address';
 if(change==='score')params.computeScoreParameters.computeMethod='custom';
 if(change==='whitelist')params.whitelist=[t.usde];
 expect(resolveMerklRules(parseMerklOpportunity({opportunity:f.supply})!,f.supplyDetail,f.p.address as `0x${string}`).status).toBe('unsupported');
});
it('withholds an opportunity when native token sides, underlying, pool or chain cannot be verified',async()=>{
 const f=plasmaMerklFixture(),op=resolveMerklRules(parseMerklOpportunity({opportunity:f.supply})!,f.supplyDetail,f.p.address as `0x${string}`);
 if(op.rules?.kind!=='aave-v3')throw Error('Missing parsed rules');
 await expect(verifyAaveV3Rules(op.rules,{...f.client,getChainId:async()=>1} as any,9745)).rejects.toThrow('network');
 await expect(verifyAaveV3Rules({...op.rules,target:{...op.rules.target,underlying:t.usdt}},f.client,9745)).rejects.toThrow('underlying');
 await expect(verifyAaveV3Rules({...op.rules,requiredPool:t.ausde},f.client,9745)).rejects.toThrow('pool');
 const failed=await readMerklApr(f.p.address as `0x${string}`,f.fetcher,()=>({...f.client,readContract:async()=>{throw Error('private-provider-secret');}} as any));
 expect(failed.opportunities?.every(op=>op.status==='unsupported')).toBe(true);expect(JSON.stringify(failed)).not.toContain('private-provider-secret');
});

it('does not rebate stable-rate borrowing or guess a missing variable-debt balance',async()=>{
 const {p,rewards}=await fixture(),asset=p.protocols[0].positions[0].assets[1];
 asset.aaveVariableBorrowed=4500;
 expect(applyMerklApr(p,rewards).portfolio.protocols[0].positions[0].assets[1].merklBorrowRate?.apr).toBeCloseTo(.00830172048376129/2);
 delete asset.aaveVariableBorrowed;
 expect(applyMerklApr(p,rewards).portfolio.protocols[0].positions[0].assets[1].merklBorrowRate).toBeUndefined();
});
