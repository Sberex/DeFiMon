import { expect, it, vi } from 'vitest';
import { readSky, skySavingsApr } from '../server/adapters/sky';
import { SKY_REWARDS, SKY_SAVINGS, SKY_USDS, skyReceiptTokens } from '../server/deployments/sky';
import type { ChainClient } from '../server/rpc';
import { availableMonthlyInterest } from '../src/monthly-interest';
import { positionLinks } from '../src/position-links';
const wallet='0x1111111111111111111111111111111111111111',block=123n,WAD=10n**18n,RAY=10n**27n,YEAR=31536000;
const lower=(a:string)=>a.toLowerCase();
function fixture(options:{held?:number[];expired?:boolean;noPrice?:boolean;badAsset?:boolean;badRate?:boolean;failBalance?:boolean}={}) {
  const calls:any[]=[];
  const client={
    multicall:vi.fn(async ({contracts,...rest}:any)=>{calls.push(rest);return contracts.map((c:any)=>options.failBalance?{status:'failure',error:Error('private-key')}:{status:'success',result:(options.held??[0,4]).includes([...SKY_SAVINGS,...SKY_REWARDS].findIndex(v=>lower(v.address)===lower(c.address)))?100n*WAD:0n});}),
    getBlock:async (q:any)=>{calls.push(q);return {timestamp:1000n};},
    readContract:vi.fn(async ({address,functionName,args,...rest}:any)=>{
      calls.push(rest);const vault=SKY_SAVINGS.find(v=>lower(v.address)===lower(address)),pool=SKY_REWARDS.find(v=>lower(v.address)===lower(address));
      if(functionName==='asset')return options.badAsset?wallet:vault!.asset;
      if(functionName==='decimals')return 18;
      if(functionName==='symbol')return lower(address)===lower(SKY_USDS)?'USDS':lower(address)===lower(SKY_SAVINGS[2].asset)?'DAI':'SPK';
      if(functionName==='convertToAssets')return args[0]*11n/10n;
      if(['ssr','str','dsr'].includes(functionName)){if(options.badRate)throw Error('private-rate');return RAY+BigInt(Math.floor(1e27*.05/YEAR));}
      if(functionName==='stakingToken')return options.badAsset?wallet:SKY_USDS;
      if(functionName==='rewardsToken')return pool!.reward;
      if(functionName==='totalSupply')return 10000n*WAD;
      if(functionName==='rewardRate')return WAD;
      if(functionName==='periodFinish')return options.expired?999n:10000000n;
      if(functionName==='earned')return 7n*WAD;
      throw Error('Unexpected read '+functionName);
    }),
  } as unknown as ChainClient;
  const prices=vi.fn(async()=>options.noPrice?new Map<string,number>():new Map([[lower(SKY_USDS),.99],[lower(SKY_SAVINGS[2].asset),1],[lower(SKY_REWARDS[1].reward),.02]]));
  return {client,prices,calls};
}
it('uses verified ERC4626 underlying balances and current ray APR, and values reward emissions separately',async()=>{
 const f=fixture(),r=await readSky(f.client,wallet,block,'ethereum',f.prices);
 expect(r.status).toBe('ok');expect(r.positions).toHaveLength(2);
 expect(r.positions[0]).toMatchObject({suppliedUsd:108.9,debtUsd:0,receiptTokens:[SKY_SAVINGS[0].address]});
 expect(r.positions[0].assets[0].supplied).toBe(110);expect(r.positions[0].assets[0].supplyRate?.apr).toBeCloseTo(.05);
 const rewardApr=YEAR*.02/(10000*.99);expect(r.positions[1].assets[0].supplyRate?.apr).toBeCloseTo(rewardApr);
 expect(r.positions[1].suppliedUsd).toBe(99);expect(r.positions[1].notes.join(' ')).toContain('7 SPK');
 const totals=availableMonthlyInterest([r],[]);expect(totals.nplUsd).toBeCloseTo(108.9*.05/12+99*rewardApr/12);
 expect(f.calls.every(c=>c.blockNumber===block)).toBe(true);
 expect(positionLinks('sky','Ethereum',r.positions[0])[0].url).toBe('https://app.sky.money/earn');
});
it('handles stUSDS and legacy sDAI with their own verified underlying and rate contracts',async()=>{
 const f=fixture({held:[1,2]}),r=await readSky(f.client,wallet,block,'ethereum',f.prices);
 expect(r.status).toBe('ok');expect(r.positions.map(p=>p.assets[0].symbol)).toEqual(['USDS','DAI']);
 expect(r.positions.every(p=>p.receiptTokens?.length===1)).toBe(true);
 expect(skyReceiptTokens('ethereum')).toHaveLength(3);expect(skyReceiptTokens('base')).toEqual([]);
});
it('stops income at periodFinish even when a stale nonzero rewardRate remains stored',async()=>{
 const f=fixture({held:[4],expired:true}),r=await readSky(f.client,wallet,block,'ethereum',f.prices);
 expect(r.positions[0].assets[0].supplyRate?.apr).toBe(0);expect(availableMonthlyInterest([r],[]).nplUsd).toBe(0);
 expect(r.positions[0].notes.join(' ')).toContain('Unclaimed rewards: 7 SPK');
});
it('does not assign a monetary APR to Chronicle points',async()=>{
 const f=fixture({held:[6]}),r=await readSky(f.client,wallet,block,'ethereum',f.prices);
 expect(r.status).toBe('ok');expect(r.positions[0].assets[0].supplyRate?.apr).toBe(0);
 expect(r.positions[0].notes.join(' ')).toContain('no verified cash value');
});
it('retains deposits and unknown rates or prices instead of substituting a peg or zero income',async()=>{
 const f=fixture({held:[0],badRate:true}),r=await readSky(f.client,wallet,block,'ethereum',f.prices);
 expect(r.status).toBe('partial');expect(r.balanceDiscoveryComplete).toBe(true);expect(r.positions[0].suppliedUsd).toBe(108.9);expect(r.positions[0].assets[0].supplyRate?.apr).toBeNull();
 const g=fixture({held:[0,4],noPrice:true}),u=await readSky(g.client,wallet,block,'ethereum',g.prices);
 expect(u.positions.every(p=>p.suppliedUsd===null)).toBe(true);expect(u.positions[0].assets[0].supplied).toBe(110);expect(u.positions[1].assets[0].supplyRate?.apr).toBeNull();
 expect(JSON.stringify(r)).not.toContain('private-rate');
});
it('keeps unreadable or mismatched products unknown while preserving other protocol reads',async()=>{
 for(const options of [{failBalance:true},{badAsset:true}]){
  const f=fixture(options),r=await readSky(f.client,wallet,block,'ethereum',f.prices);
  expect(r.status).toBe('partial');expect(r.balanceDiscoveryComplete).toBe(false);expect(r.positions.every(p=>p.suppliedUsd===null)).toBe(true);expect(JSON.stringify(r)).not.toContain('private-key');
 }
});
it('verifies an empty wallet without making price requests and rejects unverified chains',async()=>{
 const f=fixture({held:[]}),r=await readSky(f.client,wallet,block,'ethereum',f.prices);
 expect(r).toMatchObject({status:'ok',balanceDiscoveryComplete:true,positions:[]});expect(f.prices).not.toHaveBeenCalled();
 await expect(readSky(f.client,wallet,block,'base',f.prices)).rejects.toThrow('only verified on Ethereum');
 expect(skySavingsApr(RAY)).toBe(0);expect(()=>skySavingsApr(RAY-1n)).toThrow();
});
