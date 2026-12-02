import {expect,it} from 'vitest';
import {readMerklApr,resolveMerklRules,parseMerklOpportunity} from '../server/merkl-apr';
import {verifyMorphoCollateralRules} from '../server/morpho-merkl-rules';
import {applyMerklApr} from '../src/merkl-rates';
import {supplyApr,positionMonthlyInterest} from '../src/monthly-interest';
import {morphoCollateralFixture,morphoUsde as m} from './fixtures/merkl-morpho-collateral';
async function fixture(){const f=morphoCollateralFixture();const rewards={address:f.p.address,status:'ok' as const,networks:[],updatedAt:new Date().toISOString(),...await readMerklApr(f.p.address as `0x${string}`,f.fetcher,()=>f.client)};return {...f,rewards};}
it('applies the BORROW-labelled Morpho collateral campaign as supply income despite unrelated vault-discovery warnings',async()=>{
 const {p,rewards}=await fixture();expect(rewards.aprStatus).toBe('ok');expect(rewards.opportunities?.[0]).toMatchObject({rules:{kind:'morpho-collateral',market:m.market,core:m.core}});
 const result=applyMerklApr(p,rewards),pos=result.portfolio.protocols[0].positions[0];
 expect(result.matches).toHaveLength(1);expect(supplyApr(pos.assets[0].supplyRate,undefined,pos.assets[0].merklSupplyRate)).toBe(.0475);
 expect(pos.assets[1].merklBorrowRate).toBeUndefined();expect(positionMonthlyInterest(pos).nplUsd).toBeCloseTo((10000*.0475-9000*.0349)/12);
 expect(applyMerklApr(result.portfolio,rewards).portfolio).toEqual(result.portfolio);
});
it.each(['market','chain','collateral','loan','lltv','unread','vault','no-collateral'])('does not apply collateral rewards to mismatched %s positions',async change=>{
 const {p,rewards}=await fixture(),pos=p.protocols[0].positions[0];
 if(change==='market')pos.id='morpho-market-0x'+'f'.repeat(64);
 if(change==='chain')p.protocols[0].chain='Base';
 if(change==='collateral')pos.assets[0].address=m.pyusd;
 if(change==='loan')pos.morphoMarket!.loanAsset.address=m.usde;
 if(change==='lltv')pos.assets[0].liquidationThreshold=.86;
 if(change==='unread'){pos.assets=[];delete pos.morphoMarket;}
 if(change==='vault'){pos.id='morpho-vault-'+m.usde;pos.morphoMarket!.supplyOnly=true;}
 if(change==='no-collateral')pos.assets[0].collateral=false;
 expect(applyMerklApr(p,rewards).matches).toHaveLength(0);
});
it('allocates incentives only to pledged collateral when a row also contains ordinary loan-token deposits',async()=>{
 const {p,rewards}=await fixture(),a=p.protocols[0].positions[0].assets[0];a.collateralSupplied=4000;
 const result=applyMerklApr(p,rewards);expect(result.portfolio.protocols[0].positions[0].assets[0].merklSupplyRate?.apr).toBeCloseTo(.0475*.4);
});
it.each(['blacklist','hook','score','market','target','identifier','private','extra'])('withholds unverified campaign conditions: %s',change=>{
 const {p,raw,campaign}=morphoCollateralFixture(),params=campaign.campaigns[0].params;
 if(change==='blacklist')params.blacklist.push(p.address);
 if(change==='hook')params.hooks.push({hookType:999});
 if(change==='score')params.computeScoreParameters.computeMethod='custom';
 if(change==='market')params.market=m.market.slice(0,42);
 if(change==='target')params.targetToken=m.pyusd;
 if(change==='identifier')raw.opportunity.identifier=m.usde;
 if(change==='private')campaign.campaigns[0].isPrivate=true;
 if(change==='extra')params.minimumHealthFactor=1.5;
 expect(resolveMerklRules(parseMerklOpportunity(raw)!,campaign,p.address as `0x${string}`).status).toBe('unsupported');
});
it('verifies the full native market hash and refuses wrong chain, tokens, LLTV or unverified RPC data',async()=>{
 const f=morphoCollateralFixture(),op=resolveMerklRules(parseMerklOpportunity(f.raw)!,f.campaign,f.p.address as `0x${string}`);if(op.rules?.kind!=='morpho-collateral')throw Error('Missing rules');
 for(const patch of [{market:'0x'+'f'.repeat(64)},{loan:m.usde},{collateral:m.pyusd},{lltv:'860000000000000000'}])await expect(verifyMorphoCollateralRules({...op.rules,...patch},f.client,1,m.core as `0x${string}`)).rejects.toThrow();
 await expect(verifyMorphoCollateralRules(op.rules,{...f.client,getChainId:async()=>9745} as any,1,m.core as `0x${string}`)).rejects.toThrow('network');
 const failed=await readMerklApr(f.p.address as `0x${string}`,f.fetcher,()=>({...f.client,readContract:async()=>{throw Error('secret-rpc-url')}} as any));
 expect(failed.opportunities![0].status).toBe('unsupported');expect(JSON.stringify(failed)).not.toContain('secret-rpc-url');
});
