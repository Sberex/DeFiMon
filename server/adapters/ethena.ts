import {formatUnits,parseAbi,type Address} from 'viem';
import type {InterestRate,NetworkId,Position,ProtocolResult} from '../../src/types.js';
import type {ChainClient} from '../rpc.js';
import {ETHENA_COVERAGE,ETHENA_LOCKER,ETHENA_LOCK_TOKENS,ETHENA_VAULTS,ETHENA_ENA} from '../deployments/ethena.js';
import {walletPrices} from '../wallet-prices.js';
import {rate,unavailableRate,YEAR_SECONDS} from '../rates.js';
export const ethenaAbi=parseAbi([
 'function balanceOf(address) view returns(uint256)','function asset() view returns(address)','function decimals() view returns(uint8)',
 'function convertToAssets(uint256) view returns(uint256)','function cooldowns(address) view returns(uint104 cooldownEnd,uint152 underlyingAmount)',
 'function silo() view returns(address)','function token() view returns(address)','function stakingVault() view returns(address)',
 'function stakes(address,address) view returns(uint256 stakedAmount,uint152 coolingDownAmount,uint104 cooldownStartTimestamp)',
 'function stakeParametersByToken(address) view returns(uint8 epoch,uint248 stakeLimit,uint104 totalStaked,uint104 totalCoolingDown,uint48 cooldown)',
 'function vestingAmount() view returns(uint256)','function lastDistributionTimestamp() view returns(uint256)',
 'function vestingPeriod() view returns(uint24)','function VESTING_PERIOD() view returns(uint256)','function totalAssets() view returns(uint256)',
]);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const amount=(raw:bigint)=>{if(raw<0n)throw Error('Negative Ethena amount');const n=Number(formatUnits(raw,18));if(!Number.isFinite(n))throw Error('Invalid Ethena amount');return n;};
/** All accounting is read-only and pinned to one block; wallet receipt balances are excluded separately. */
export async function readEthena(client:ChainClient,wallet:Address,block:bigint,network:NetworkId='ethereum',prices=walletPrices):Promise<ProtocolResult>{
 if(network!=='ethereum')throw Error('Ethena staking deployments are only verified on Ethereum');
 const warnings=new Set<string>();let complete=true;
 const read=(address:Address,functionName:string,args:any[]=[])=>client.readContract({address,abi:ethenaAbi,functionName,args,blockNumber:block}as any)as Promise<any>;
 const jobs=[...ETHENA_VAULTS.flatMap(v=>[{address:v.address,functionName:'balanceOf',args:[wallet]},{address:v.address,functionName:'cooldowns',args:[wallet]}]),...ETHENA_LOCK_TOKENS.map(t=>({address:ETHENA_LOCKER,functionName:'stakes',args:[wallet,t]}))];
 const identities=new Map<string,Promise<void>>(),rates=new Map<string,Promise<InterestRate>>();
 const verify=(v:typeof ETHENA_VAULTS[number])=>{
  if(!identities.has(v.address))identities.set(v.address,(async()=>{const [asset,decimals,underlyingDecimals]=await Promise.all([read(v.address,'asset'),read(v.address,'decimals'),read(v.asset,'decimals')]);if(!same(asset,v.asset)||decimals!==18||underlyingDecimals!==18)throw Error('Ethena vault identity mismatch');})());
  return identities.get(v.address)!;
 };
 const yieldFor=(v:typeof ETHENA_VAULTS[number])=>{
  if(!rates.has(v.address))rates.set(v.address,(async()=>{
   try{const [vesting,last,period,total,snapshot]=await Promise.all([read(v.address,'vestingAmount'),read(v.address,'lastDistributionTimestamp'),read(v.address,v.periodGetter),read(v.address,'totalAssets'),client.getBlock({blockNumber:block})]);
    const duration=BigInt(period);if(vesting<0n||last<0n||last>snapshot.timestamp||duration<0n||total<=0n)throw Error('Invalid vesting observations');
    if(duration===0n||vesting===0n||snapshot.timestamp>=last+duration)return rate(0,`No active ${v.symbol} reward vesting at this block. Past distributions and future rewards are not extrapolated; points and campaign incentives are excluded.`);
    const apr=Number(vesting)/Number(duration)*YEAR_SECONDS/Number(total);if(!Number.isFinite(apr)||apr<0)throw Error('Invalid Ethena reward rate');
    return rate(apr,`Current ${v.symbol} underlying reward vesting per second ÷ totalAssets, annualized without compounding. The current distribution ends ${new Date(Number(last+duration)*1000).toISOString()}. This instantaneous rate is not a trailing APY and can fall to zero when vesting ends. Points and campaign rewards excluded.`,true);
   }catch{return unavailableRate('Ethena current reward vesting could not be verified. Principal remains visible; monetary income is unknown, not zero.');}
  })());return rates.get(v.address)!;
 };
 const result=():ProtocolResult=>({id:'ethena',name:'Ethena',coverage:ETHENA_COVERAGE,status:warnings.size?'partial':'ok',balanceDiscoveryComplete:complete,positions,message:warnings.size?[...warnings].join(' '):undefined});
 const positions:Position[]=[];
 const unknown=(index:number)=>{
  complete=false;warnings.add('Some Ethena holdings could not be verified. Their value is unknown and excluded from totals.');
  positions.push({id:`ethena-unknown-${index}`,label:'Ethena holding · unverified',depositOnly:true,suppliedUsd:null,debtUsd:0,healthFactor:null,risk:'unknown',assets:[],notes:['The provider did not return a verified balance/conversion. No balance or price has been guessed.']});
 };
 let balances:({status:'success';result:unknown}|{status:'failure';error?:unknown})[];
 try{balances=await client.multicall({contracts:jobs.map(j=>({...j,abi:ethenaAbi})),blockNumber:block,allowFailure:true,batchSize:4096});if(balances.length!==jobs.length)throw Error('Incomplete Ethena balances');}catch{jobs.forEach((_,i)=>unknown(i));return result();}
 const underlyingPrices=prices(client,network,block,ETHENA_VAULTS.map(v=>({address:v.asset,decimals:18}))).catch(()=>new Map<string,number>());
 await Promise.all(jobs.map(async(job,index)=>{
  const row=balances[index];if(row.status!=='success'){unknown(index);return;}
  try{
   const notes:string[]=['Direct Ethena holdings only. Balances and conversions are pinned to the displayed block. Redemption value is not a guarantee of immediate withdrawal liquidity.'];
   let raw:bigint,asset:Address,symbol:string,label:string,quote:InterestRate,receiptTokens:Address[]=[],market:Address=job.address;
   if(index<ETHENA_VAULTS.length*2){
    const v=ETHENA_VAULTS[Math.floor(index/2)];await verify(v);asset=v.asset;symbol=v.assetSymbol;receiptTokens=[v.address];
    if(index%2===0){const shares=row.result as bigint;if(shares===0n)return;raw=await read(v.address,'convertToAssets',[shares]);if(raw<=0n)throw Error('Invalid share redemption');label=`${symbol} staking · ${v.symbol}`;quote=await yieldFor(v);notes.push(`${amount(shares).toLocaleString('en-US',{maximumSignificantDigits:12})} ${v.symbol} wallet shares converted to ${symbol}. Receipt shares are excluded from Wallet tokens totals.`);}
    else{const cooldown=row.result as readonly[bigint,bigint];raw=cooldown[1];if(raw===0n)return;if(cooldown[0]<=0n)throw Error('Invalid cooldown');label=`${symbol} unstaking · withdrawal pending`;quote=rate(0,'Shares have already been burned. This fixed underlying claim does not continue earning staking yield.');notes.push(`Underlying claim in the ${v.symbol} silo. Claimable after ${new Date(Number(cooldown[0])*1000).toISOString()}. This amount is not included in the live share balance.`);}
   }else{
    const token=ETHENA_LOCK_TOKENS[index-ETHENA_VAULTS.length*2],stake=row.result as readonly[bigint,bigint,bigint];raw=stake[0]+stake[1];if(raw===0n)return;
    const params=await read(ETHENA_LOCKER,'stakeParametersByToken',[token]);
    if(stake[0]<0n||stake[1]<0n||params[2]<stake[0]||params[3]<stake[1])throw Error('Invalid locked stake');
    const v=ETHENA_VAULTS.find(v=>same(v.address,token));asset=v?.asset??token;symbol=v?.assetSymbol??(same(token,ETHENA_ENA)?'ENA':'USDe');
    if(v){await verify(v);raw=await read(v.address,'convertToAssets',[raw]);if(raw<=0n)throw Error('Invalid locked-share conversion');quote=await yieldFor(v);}
    else{if(await read(token,'decimals')!==18)throw Error('Unexpected token precision');quote=rate(0,'The locking contract pays no base token interest. Non-cash points, boosts and unverified campaign incentives are excluded.');}
    label=`${symbol} farming · locked ${v?.symbol??symbol}`;market=ETHENA_LOCKER;
    notes.push(`Locked: ${amount(stake[0]).toLocaleString('en-US',{maximumSignificantDigits:12})} ${v?.symbol??symbol}; cooling down: ${amount(stake[1]).toLocaleString('en-US',{maximumSignificantDigits:12})}. Staked and cooling-down amounts are disjoint and included once.`);
    if(stake[1]>0n){const end=stake[2]+BigInt(params[4]);notes.push(`Lock withdrawal cooldown ends ${new Date(Number(end)*1000).toISOString()}. Withdrawing a staking share may require the separate underlying-asset unstaking step on Ethena.`);}
    notes.push('Locking boosts/points are not assigned a cash value. Locked staking shares continue following their underlying redemption rate.');
   }
   const supplied=amount(raw),p=await underlyingPrices,price=p.get(asset.toLowerCase()),priceUsd=typeof price==='number'&&Number.isFinite(price)&&price>0?price:null;
   if(priceUsd===null)warnings.add('Some Ethena underlying USD prices are unavailable. Verified token balances remain visible.');
   if(quote.apr===null)warnings.add('Some Ethena current staking rates are unavailable. Verified principal remains visible.');
   positions.push({id:`ethena-${index}-${market.toLowerCase()}`,label,marketAddress:market,depositOnly:true,receiptTokens,suppliedUsd:priceUsd===null?null:supplied*priceUsd,debtUsd:0,healthFactor:null,risk:'no-debt',assets:[{address:asset,symbol,supplied,borrowed:0,priceUsd,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,supplyRate:quote}],notes});
  }catch{unknown(index);}
 }));
 positions.sort((a,b)=>(b.suppliedUsd??-1)-(a.suppliedUsd??-1));
 return result();
}
