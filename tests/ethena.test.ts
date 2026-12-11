import {expect,it,vi} from 'vitest';
import {readEthena} from '../server/adapters/ethena';
import {ETHENA_VAULTS,ETHENA_LOCKER,ETHENA_ENA,ETHENA_USDE,ethenaReceiptTokens} from '../server/deployments/ethena';
import {marketProtocolIds,networks} from '../server/networks';
import {positionLinks} from '../src/position-links';
import {availableMonthlyInterest} from '../src/monthly-interest';
import type {ChainClient} from '../server/rpc';
const wallet='0x1111111111111111111111111111111111111111',block=123n,WAD=10n**18n;
function fixture(o:{direct?:boolean;cooldown?:boolean;lockCooling?:boolean;noPrice?:boolean;failIndex?:number;badAsset?:boolean;badConversion?:boolean;rateFailure?:boolean;expiredRewards?:boolean}={}){
 const calls:any[]=[];
 const client={multicall:vi.fn(async(q:any)=>{calls.push(q);return q.contracts.map((_:any,i:number)=>i===o.failIndex?{status:'failure',error:Error('secret-rpc-key')}:{status:'success',result:i===0?(o.direct?10n*WAD:0n):i===1?(o.cooldown?[1000n,5n*WAD]:[0n,0n]):i===2?0n:i===3?[0n,0n]:i===5?[100n*WAD,o.lockCooling?20n*WAD:0n,500n]:[0n,0n,0n]});}),getBlock:vi.fn(async(q:any)=>{calls.push(q);return {timestamp:1000n};}),readContract:vi.fn(async(q:any)=>{calls.push(q);const v=ETHENA_VAULTS.find(v=>v.address.toLowerCase()===q.address.toLowerCase());
  if(q.functionName==='asset')return o.badAsset?wallet:v!.asset;
  if(q.functionName==='decimals')return 18;
  if(q.functionName==='convertToAssets'){if(o.badConversion)throw Error('private-conversion-key');return q.args[0]*11n/10n;}
  if(q.functionName==='stakeParametersByToken')return [2,10000n*WAD,1000n*WAD,100n*WAD,100n];
  if(q.functionName==='vestingAmount'){if(o.rateFailure)throw Error('private-rate-key');return 100n*WAD;}
  if(q.functionName==='lastDistributionTimestamp')return o.expiredRewards?0n:900n;
  if(['vestingPeriod','VESTING_PERIOD'].includes(q.functionName))return 1000n;
  if(q.functionName==='totalAssets')return 10000n*WAD;
  throw Error('Unexpected method '+q.functionName);
 })}as unknown as ChainClient;
 const prices=vi.fn(async()=>o.noPrice?new Map<string,number>():new Map([[ETHENA_ENA.toLowerCase(),.1],[ETHENA_USDE.toLowerCase(),.99]]));return{client,prices,calls};
}
it('converts locked sENA including disjoint cooling-down shares into ENA once at the pinned block',async()=>{
 const f=fixture({lockCooling:true}),r=await readEthena(f.client,wallet,block,'ethereum',f.prices);
 expect(r.status).toBe('ok');expect(r.positions).toHaveLength(1);expect(r.balanceDiscoveryComplete).toBe(true);
 const p=r.positions[0];expect(p).toMatchObject({marketAddress:ETHENA_LOCKER,depositOnly:true,debtUsd:0});expect(p.suppliedUsd).toBeCloseTo(13.2);expect(p.assets[0]).toMatchObject({symbol:'ENA',supplied:132,borrowed:0,collateral:false});
 expect(p.notes.join(' ')).toContain('cooling down: 20');expect(f.calls.every(c=>c.blockNumber===block)).toBe(true);
 expect(positionLinks('ethena','Ethereum',p)[0].url).toBe('https://app.ethena.fi/overview');
});
it('keeps wallet shares and fixed underlying silo claims separate; silo claims earn no continuing staking yield',async()=>{
 const f=fixture({direct:true,cooldown:true}),r=await readEthena(f.client,wallet,block,'ethereum',f.prices);
 expect(r.positions).toHaveLength(3);expect(r.positions.reduce((s,p)=>s+p.suppliedUsd!,0)).toBe(12.6);
 const pending=r.positions.find(p=>p.label.includes('withdrawal pending'))!;expect(pending.assets[0]).toMatchObject({supplied:5,supplyRate:{apr:0}});
 expect(r.positions.find(p=>p.label==='ENA staking · sENA')?.receiptTokens).toEqual([ETHENA_VAULTS[0].address]);
 expect(ethenaReceiptTokens('ethereum')).toEqual(ETHENA_VAULTS.map(v=>v.address));expect(ethenaReceiptTokens('base')).toEqual([]);
});
it('stops estimated reward vesting at the distribution end instead of extrapolating old emissions',async()=>{
 const f=fixture({expiredRewards:true}),r=await readEthena(f.client,wallet,block,'ethereum',f.prices);
 expect(r.positions[0].assets[0].supplyRate?.apr).toBe(0);expect(availableMonthlyInterest([r],[]).nplUsd).toBe(0);
});
it('retains token principal when a price or reward rate is unavailable, without inventing zeros',async()=>{
 const f=fixture({noPrice:true,rateFailure:true}),r=await readEthena(f.client,wallet,block,'ethereum',f.prices);
 expect(r.status).toBe('partial');expect(r.positions[0]).toMatchObject({suppliedUsd:null,assets:[{supplied:110,priceUsd:null,supplyRate:{apr:null}}]});expect(r.balanceDiscoveryComplete).toBe(true);expect(JSON.stringify(r)).not.toContain('private-rate-key');
});
it.each([{failIndex:5},{badAsset:true},{badConversion:true}])('does not mark unreadable held positions as empty: %s',async o=>{
 const f=fixture(o),r=await readEthena(f.client,wallet,block,'ethereum',f.prices);
 expect(r.status).toBe('partial');expect(r.balanceDiscoveryComplete).toBe(false);expect(r.positions.some(p=>p.suppliedUsd===null)).toBe(true);expect(JSON.stringify(r)).not.toContain('private-conversion-key');expect(JSON.stringify(r)).not.toContain('secret-rpc-key');
});
it('enables only the verified Ethereum deployment and excludes staking from borrowing-market discovery',async()=>{
 expect(networks.ethereum.protocolIds).toContain('ethena');expect(networks.base.protocolIds).not.toContain('ethena');expect(marketProtocolIds('ethereum')).not.toContain('ethena');
 const f=fixture();await expect(readEthena(f.client,wallet,block,'base',f.prices)).rejects.toThrow('only verified on Ethereum');
});
