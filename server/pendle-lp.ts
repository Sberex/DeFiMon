import { chainlinkPrices } from './price-oracles.js';
import {formatUnits,isAddress,parseAbi,zeroAddress,type Address} from 'viem';
import type {NetworkId,PendleLpAsset,PendleLpInfo,WalletToken} from '../src/types.js';
import type {ChainClient} from './rpc.js';
import {networks} from './networks.js';
import {walletPrices} from './wallet-prices.js';
import {pendleLpFactories} from './pendle-lp-factories.js';
import {pendleCatalog,readPendle,unavailablePendle,PENDLE_ORACLE,type PendleMarket,type PendleRead} from './pendle.js';
const abi=parseAbi([
 'function balanceOf(address) view returns(uint256)','function decimals() view returns(uint8)','function symbol() view returns(string)',
 'function factory() view returns(address)','function isValidMarket(address) view returns(bool)',
 'function readTokens() view returns(address,address,address)','function expiry() view returns(uint256)',
 'function readState(address) view returns((int256 totalPt,int256 totalSy,int256 totalLp,address treasury,int256 scalarRoot,uint256 expiry,uint256 lnFeeRateRoot,uint256 reserveFeePercent,uint256 lastLnImpliedRate))',
 'function assetInfo() view returns(uint8,address,uint8)','function exchangeRate() view returns(uint256)',
 'function getTokensOut() view returns(address[])','function previewRedeem(address,uint256) view returns(uint256)',
 'function getPtToAssetRate(address,uint32) view returns(uint256)',
 'function getRewardTokens() view returns(address[])','function redeemRewards(address) returns(uint256[])',
]);
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
const address=(a:unknown):a is Address=>typeof a==='string'&&isAddress(a,{strict:false})&&!same(a,zeroAddress);
const precision=(d:unknown):d is number=>typeof d==='number'&&Number.isInteger(d)&&d>=0&&d<=36;
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const number=(n:bigint,d:number)=>{const v=Number(formatUnits(n,d));return finite(v)?v:null;};
const freshPrice=(m:PendleMarket,timestamp:number)=>{const at=Date.parse(m.accountingAsset.priceUpdatedAt??'')/1000,v=m.accountingAsset.price?.usd;return finite(v)&&v>0&&at<=timestamp+300&&timestamp-at<=1800?v:null;};
export const PENDLE_LP_COVERAGE='Pendle V2 directly wallet-held PT/YT and native market LP tokens, including native gauge rewards. LP reserves and claimable rewards enter wallet Net value once; accrued rewards are balances, not forecast monthly income. Excludes third-party staked/wrapped LP positions, linked accounts, and PT/YT interest or rewards.';
interface LpRead {tokens:WalletToken[];complete:boolean;warnings:string[]}
/** Read-only ownership, reserve and claimable-reward observations pinned to one block. */
export async function readPendleLp(client:ChainClient,wallet:Address,blockNumber:bigint,network:NetworkId,markets:PendleMarket[],prices:typeof walletPrices=walletPrices):Promise<LpRead>{
 const warnings=new Set<string>(),tokens:WalletToken[]=[];
 const contracts=markets.map(m=>({address:m.address,abi,functionName:'balanceOf' as const,args:[wallet] as const}));
 if(!contracts.length)return {tokens,complete:true,warnings:[]};
 type BalanceResult={status:'success';result:bigint}|{status:'failure';error?:unknown};
 let balances:BalanceResult[];
 try{
  try{balances=await client.multicall({contracts,blockNumber,allowFailure:true,batchSize:8192}) as BalanceResult[];}
  catch{balances=await client.multicall({contracts,blockNumber,allowFailure:true,batchSize:2048}) as BalanceResult[];}
  if(balances.length!==markets.length)throw Error();
  const missing=balances.flatMap((b,i)=>b.status==='success'?[]:[i]);
  if(missing.length)try{const rows=await client.multicall({contracts:missing.map(i=>contracts[i]),blockNumber,allowFailure:true,batchSize:2048}) as BalanceResult[];if(rows.length===missing.length)rows.forEach((b,j)=>{if(b.status==='success')balances[missing[j]]=b;});}catch{/* Keep verified balances. */}
 }catch{return {tokens,complete:false,warnings:['Pendle LP balances could not be checked through this chain’s RPC. LP holdings are unknown.']};}
 const complete=balances.every(b=>b.status==='success'&&typeof b.result==='bigint'&&b.result>=0n);
 if(!complete)warnings.add('Some Pendle LP balances could not be checked. Additional LP holdings are unknown.');
 const held=markets.flatMap((market,i)=>{const b=balances[i];return b.status==='success'&&typeof b.result==='bigint'&&b.result>0n?[{market,raw:b.result}]:[];});
 if(!held.length)return {tokens,complete,warnings:[...warnings]};
 let timestamp=NaN;try{timestamp=Number((await client.getBlock({blockNumber})).timestamp);}catch{/* Only freshness-dependent USD prices remain unknown. */}
 const read=(a:Address,fn:any,args:any[]=[])=>client.readContract({address:a,abi,functionName:fn,args,blockNumber} as any) as Promise<any>;
 type Pending={token:WalletToken;market:PendleMarket;syAssets:bigint|null;ptAssets:bigint|null;rewardMeta:{row:PendleLpAsset;decimals:number}[];rewardsVerified:boolean};
 const pending:Pending[]=[];let next=0;
 await Promise.all(Array.from({length:Math.min(4,held.length)},async()=>{while(next<held.length){
  const {market:m,raw}=held[next++];
  const info:PendleLpInfo={marketAddress:m.address,syAddress:m.sy.address,blockNumber:String(blockNumber),expiry:null,matured:null,syBalance:null,assets:[],rewards:[],capitalValueUsd:null,rewardsValueUsd:null,valueComplete:false,notes:['LP reserves are prorated by wallet LP shares divided by total LP supply. The SY leg is displayed in its underlying token when a verified redemption preview is available. USD valuation uses the SY accounting rate and Pendle PT oracle at this block; no stablecoin peg is assumed.']};
  const token:WalletToken={address:m.address,symbol:`LP ${m.underlyingAsset?.symbol??m.sy.symbol} / ${m.pt.symbol}`,balance:null,priceUsd:null,valueUsd:null,category:'Other',pendleLp:info};
  const p:Pending={token,market:m,syAssets:null,ptAssets:null,rewardMeta:[],rewardsVerified:false};pending.push(p);
  try{
   const factory=await read(m.address,'factory');
   if(!address(factory)||!pendleLpFactories[network]?.some(f=>same(f,factory))||!await read(factory,'isValidMarket',[m.address]))throw Error('Unverified market factory');
   const [refs,state,lpDecimals,ptDecimals,syDecimals,asset,expiry,rate]=await Promise.all([read(m.address,'readTokens'),read(m.address,'readState',[zeroAddress]),read(m.address,'decimals'),read(m.pt.address,'decimals'),read(m.sy.address,'decimals'),read(m.sy.address,'assetInfo'),read(m.address,'expiry'),read(m.sy.address,'exchangeRate')]);
   if([state.totalLp,state.totalPt,state.totalSy,state.expiry,expiry,rate].some(v=>typeof v!=='bigint')||!same(refs[0],m.sy.address)||!same(refs[1],m.pt.address)||!same(refs[2],m.yt.address)||!precision(lpDecimals)||ptDecimals!==m.pt.decimals||syDecimals!==m.sy.decimals||!precision(ptDecimals)||!precision(syDecimals)||!same(asset[1],m.accountingAsset.address)||asset[2]!==m.accountingAsset.decimals||ptDecimals!==asset[2]||expiry!==BigInt(Date.parse(m.expiry)/1000)||state.expiry!==expiry||state.totalLp<=0n||raw>state.totalLp||state.totalPt<0n||state.totalSy<0n||rate<=0n)throw Error('Unverified pool accounting');
   token.balance=number(raw,lpDecimals);info.expiry=Number(expiry);info.matured=Number.isFinite(timestamp)?info.expiry<=timestamp:null;
   const syRaw=BigInt(state.totalSy)*raw/BigInt(state.totalLp),ptRaw=BigInt(state.totalPt)*raw/BigInt(state.totalLp);
   info.syBalance=number(syRaw,syDecimals);p.syAssets=syRaw*rate/10n**18n;
   const syLeg:PendleLpAsset={address:m.sy.address,symbol:m.sy.symbol,balance:info.syBalance,valueUsd:null};
   info.assets=[syLeg,{address:m.pt.address,symbol:m.pt.proName??m.pt.symbol,balance:number(ptRaw,ptDecimals),valueUsd:null}];
   try{const ptRate:bigint=ptRaw===0n?0n:await read(PENDLE_ORACLE,'getPtToAssetRate',[m.address,0]);if(ptRate<0n)throw Error();p.ptAssets=ptRaw*ptRate/10n**18n;}catch{info.notes.push('The PT oracle rate is unavailable. LP capital value remains unknown.');}
   const underlying=m.underlyingAsset;
   if(underlying&&underlying.chainId===networks[network].id&&address(underlying.address))try{
    const outs:Address[]=await read(m.sy.address,'getTokensOut');
    if(!outs.some(a=>same(a,underlying.address))||await read(underlying.address,'decimals')!==underlying.decimals)throw Error();
    const output:bigint=syRaw===0n?0n:await read(m.sy.address,'previewRedeem',[underlying.address,syRaw]);if(output<0n)throw Error();
    Object.assign(syLeg,{address:underlying.address,symbol:underlying.symbol,balance:number(output,underlying.decimals)});
   }catch{info.notes.push('Underlying redemption preview unavailable; the SY token balance is shown instead.');}
   try{
    const rewards:Address[]=await read(m.address,'getRewardTokens');
    if(!Array.isArray(rewards)||rewards.length>32||rewards.some(a=>!address(a))||new Set(rewards.map(a=>a.toLowerCase())).size!==rewards.length)throw Error();
    // eth_call only: simulates checkpointing and claiming to reveal claimable amounts.
    // No signer, approval, transaction broadcast or actual reward transfer is used.
    const amounts:readonly bigint[]=rewards.length?(await client.simulateContract({address:m.address,abi,functionName:'redeemRewards',args:[wallet],account:wallet,blockNumber})).result:[];
    if(amounts.length!==rewards.length||amounts.some(v=>typeof v!=='bigint'||v<0n))throw Error();
    let valid=true;
    await Promise.all(rewards.map(async(a,i)=>{const row:PendleLpAsset={address:a,symbol:`${a.slice(0,6)}…${a.slice(-4)}`,balance:null,valueUsd:null};info.rewards.push(row);try{const [decimals,symbol]=await Promise.all([read(a,'decimals'),read(a,'symbol')]);if(!precision(decimals)||typeof symbol!=='string'||!symbol||symbol.length>160)throw Error();row.symbol=symbol;row.balance=number(amounts[i],decimals);p.rewardMeta.push({row,decimals});}catch{valid=false;}}));p.rewardsVerified=valid;
   }catch{info.notes.push('Claimable LP rewards could not be verified. They are unknown, not zero.');}
  }catch{info.notes.push('The native Pendle factory, pool identity, reserve units or share accounting could not be verified. LP value is unknown.');warnings.add('Some held Pendle LP identities or reserve accounting could not be verified. Their values are unknown.');}
 }}));
 const quoteContracts=pending.filter(p=>p.syAssets!==null&&p.market.accountingAsset.chainId===networks[network].id&&(freshPrice(p.market,timestamp)===null||!!chainlinkPrices.sourceFor(network,p.market.accountingAsset.address))).map(p=>({address:p.market.accountingAsset.address,decimals:p.market.accountingAsset.decimals}));
 let quotePrices=new Map<string,number>();if(quoteContracts.length)try{quotePrices=await prices(client,network,blockNumber,quoteContracts);}catch{/* No cached quote is substituted. */}
 const rewardContracts=pending.flatMap(p=>p.rewardMeta.map(({row,decimals})=>({address:row.address as Address,decimals})));
 let rewardPrices=new Map<string,number>();if(rewardContracts.length)try{rewardPrices=await prices(client,network,blockNumber,rewardContracts);}catch{/* Rewards stay unpriced; capital is retained. */}
 const preferredQuotes=await chainlinkPrices.read(network,quoteContracts.map(t=>t.address),{client,blockNumber});
 for(const p of pending){
  const info=p.token.pendleLp!,observed=quotePrices.get(p.market.accountingAsset.address.toLowerCase()),quote=preferredQuotes.has(p.market.accountingAsset.address.toLowerCase())?preferredQuotes.get(p.market.accountingAsset.address.toLowerCase())!.priceUsd:freshPrice(p.market,timestamp)??(finite(observed)&&observed>0?observed:null);
  if(quote!==null&&p.syAssets!==null&&p.ptAssets!==null){
   info.assets[0].valueUsd=number(p.syAssets,p.market.accountingAsset.decimals)!*quote;info.assets[1].valueUsd=number(p.ptAssets,p.market.accountingAsset.decimals)!*quote;
   const total=info.assets.reduce((s,a)=>s+a.valueUsd!,0);info.capitalValueUsd=finite(total)?total:null;
  }
  for(const {row} of p.rewardMeta){const price=rewardPrices.get(row.address.toLowerCase());row.valueUsd=row.balance===0?0:row.balance!==null&&finite(price)&&price>0?row.balance*price:null;if(!finite(row.valueUsd))row.valueUsd=null;}
  const allRewards=p.rewardsVerified&&info.rewards.every(r=>r.valueUsd!==null);
  info.rewardsValueUsd=allRewards?info.rewards.reduce((s,r)=>s+r.valueUsd!,0):null;
  info.valueComplete=info.capitalValueUsd!==null&&allRewards;
  if(info.capitalValueUsd!==null){const value=info.capitalValueUsd+info.rewards.reduce((s,r)=>s+(r.valueUsd??0),0);p.token.valueUsd=finite(value)?value:null;p.token.priceUsd=p.token.balance&&p.token.valueUsd!==null?p.token.valueUsd/p.token.balance:null;}
  if(!info.valueComplete)warnings.add('Some Pendle LP capital or claimable-reward USD values are unavailable. Only verified priced amounts are included in wallet Net value.');
  info.notes.push('Unclaimed LP rewards are included once in this position’s known USD value. They are accrued balances, not monthly earnings or an APR forecast. Third-party staked/wrapped LP tokens are outside this reader’s coverage.');
  tokens.push(p.token);
 }
 tokens.sort((a,b)=>(b.valueUsd??-1)-(a.valueUsd??-1));return {tokens,complete,warnings:[...warnings]};
}
export async function readPendleHoldings(client:ChainClient,wallet:Address,block:bigint,network:NetworkId,catalog=pendleCatalog,prices:typeof walletPrices=walletPrices):Promise<PendleRead>{
 let markets:PendleMarket[];try{markets=await catalog(network);}catch{const r=unavailablePendle(network,block);r.coverage.coverage=PENDLE_LP_COVERAGE;r.coverage.lpBalanceDiscoveryComplete=false;r.coverage.message+=' LP holdings have not been checked.';return r;}
 const [py,lp]=await Promise.all([readPendle(client,wallet,block,network,async()=>markets,undefined,prices),readPendleLp(client,wallet,block,network,markets,prices).catch(()=>({tokens:[],complete:false,warnings:['Pendle LP discovery could not complete. LP holdings are unknown.']}))]);
 const warnings=[py.coverage.message,...lp.warnings].filter(Boolean);
 return {tokens:[...py.tokens,...lp.tokens],coverage:{...py.coverage,status:py.coverage.status==='error'&&!lp.tokens.length&&!lp.complete?'error':py.coverage.status==='ok'&&!lp.warnings.length&&lp.complete?'ok':'partial',coverage:PENDLE_LP_COVERAGE,pyMessage:py.coverage.message,lpMessage:lp.warnings.join(' ')||undefined,lpBalanceDiscoveryComplete:lp.complete&&py.coverage.balanceDiscoveryComplete!==false,message:warnings.join(' ')||undefined}};
}
