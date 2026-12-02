import {isAddress,parseAbi,type Address} from 'viem';
import type {MerklOpportunity,MerklV3Rules} from '../src/types.js';
import type {ChainClient} from './rpc.js';
const address=(v:unknown):string=>{if(typeof v!=='string'||!isAddress(v,{strict:false})||/^0x0{40}$/i.test(v))throw Error('Invalid Aave campaign address');return v.toLowerCase();};
const list=(v:unknown):any[]=>{if(!Array.isArray(v)||v.length>100)throw Error('Invalid Aave campaign list');return v;};
export const isV3Opportunity=(op:MerklOpportunity)=>op.protocol==='aave'&&((op.type==='AAVE_SUPPLY'||op.type==='AAVE_NET_LENDING')&&op.action==='LEND'||op.type==='AAVE_NET_BORROWING'&&op.action==='BORROW');
export function parseAaveV3Rules(op:MerklOpportunity,p:Record<string,any>):MerklV3Rules{
 const plainSupply=op.type==='AAVE_SUPPLY';
 const allowed=['hooks','tokens','duration','blacklist','whitelist','forwarders','forwardingList','forwardingEnabled','symbolRewardToken','decimalsRewardToken','computeScoreParameters','distributionMethodParameters',...(plainSupply?['targetToken','underlyingToken','symbolTargetToken','decimalsTargetToken','symbolUnderlyingToken','decimalsUnderlyingToken']:['borrowingToken','lendingToken','borrowTokens','supplyTokens'])];
 if(Object.keys(p).some(k=>!allowed.includes(k)))throw Error('Unsupported Aave campaign condition');
 const mappings=plainSupply?[{wrapper:address(p.targetToken),underlying:address(p.underlyingToken)}]:list(p.tokens).map(t=>({wrapper:address(t.tokenAddress),underlying:address(t.underlyingToken)}));
 if(!mappings.length||new Set(mappings.map(t=>t.wrapper)).size!==mappings.length)throw Error('Conflicting Aave receipt mapping');
 const targetWrapper=address(plainSupply?p.targetToken:op.action==='BORROW'?p.borrowingToken:p.lendingToken);
 const target=mappings.find(t=>t.wrapper===targetWrapper);if(!target||!op.tokens.some(t=>[target.wrapper,target.underlying].includes(t.toLowerCase())))throw Error('Aave campaign token mismatch');
 const offsets=plainSupply?[]:list(op.action==='BORROW'?p.supplyTokens:p.borrowTokens).map(wrapper=>{const token=mappings.find(t=>t.wrapper===address(wrapper));if(!token||token.wrapper===target.wrapper)throw Error('Incomplete Aave offset mapping');return token;});
 const excludedBorrowings:{wrapper:string;underlying:string}[]=[];
 let maximumHealthFactor:number|undefined,requiredPool:string|undefined;
 for(const hook of list(p.hooks??[])){
  if(!plainSupply)throw Error('Unsupported Aave campaign hook');
  if(hook.hookType===17&&hook.protocol===0&&hook.chainId===op.chainId){
   if(Object.keys(hook).some(k=>!['hookType','protocol','chainId','targetBytesLike','healthFactorThreshold'].includes(k)))throw Error('Unsupported Aave health-factor condition');
   const maximum=typeof hook.healthFactorThreshold==='string'?Number(hook.healthFactorThreshold):NaN,pool=address(hook.targetBytesLike);
   if(!Number.isFinite(maximum)||maximum<=0||maximum>1000||requiredPool&&requiredPool!==pool)throw Error('Invalid Aave health-factor hook');
   requiredPool=pool;maximumHealthFactor=Math.min(maximumHealthFactor??maximum,maximum);
  }else if(hook.hookType===14&&hook.protocol===2&&hook.computeChainId===op.chainId){
   if(Object.keys(hook).some(k=>!['hookType','protocol','computeChainId','borrowBytesLike'].includes(k)))throw Error('Unsupported Aave borrowing exclusion');
   // BORROW_BLACKLIST / Aave v3: these are native variable-debt receipts.
   for(const wrapper of list(hook.borrowBytesLike))excludedBorrowings.push({wrapper:address(wrapper),underlying:''});
  }else throw Error('Unsupported Aave campaign hook');
 }
 return {kind:'aave-v3',side:op.action==='BORROW'?'BORROW':'LEND',net:!plainSupply,target,offsets,excludedBorrowings,...(maximumHealthFactor===undefined?{}:{maximumHealthFactor}),...(requiredPool?{requiredPool}:{})};
}
const receiptAbi=parseAbi(['function POOL() view returns(address)','function UNDERLYING_ASSET_ADDRESS() view returns(address)']);
const poolAbi=parseAbi(['function getReserveData(address) view returns (((uint256 data) configuration,uint128 liquidityIndex,uint128 currentLiquidityRate,uint128 variableBorrowIndex,uint128 currentVariableBorrowRate,uint128 currentStableBorrowRate,uint40 lastUpdateTimestamp,uint16 id,address aTokenAddress,address stableDebtTokenAddress,address variableDebtTokenAddress,address interestRateStrategyAddress,uint128 accruedToTreasury,uint128 unbacked,uint128 isolationModeTotalDebt))']);
export async function verifyAaveV3Rules(rules:MerklV3Rules,client:ChainClient,chainId:number,blockNumber?:bigint):Promise<MerklV3Rules>{
 if(await client.getChainId()!==chainId)throw Error('Wrong Aave reward network');
 const block=blockNumber??await client.getBlockNumber();
 const verify=async(token:{wrapper:string;underlying:string},side:'LEND'|'BORROW')=>{
  const [pool,underlying]=await Promise.all([client.readContract({address:token.wrapper as Address,abi:receiptAbi,functionName:'POOL',blockNumber:block}),client.readContract({address:token.wrapper as Address,abi:receiptAbi,functionName:'UNDERLYING_ASSET_ADDRESS',blockNumber:block})]);
  if(token.underlying&&address(underlying)!==token.underlying)throw Error('Aave receipt underlying mismatch');
  const reserve=await client.readContract({address:pool,abi:poolAbi,functionName:'getReserveData',args:[underlying],blockNumber:block});
  if(address(side==='LEND'?reserve.aTokenAddress:reserve.variableDebtTokenAddress)!==token.wrapper)throw Error('Aave receipt side mismatch');
  return {pool:address(pool),wrapper:token.wrapper,underlying:address(underlying)};
 };
 const target=await verify(rules.target,rules.side),offsets=[],excludedBorrowings=[];
 for(const token of rules.offsets)offsets.push(await verify(token,rules.side==='LEND'?'BORROW':'LEND'));
 for(const token of rules.excludedBorrowings)excludedBorrowings.push(await verify(token,'BORROW'));
 if(rules.requiredPool&&rules.requiredPool!==target.pool||[...offsets,...excludedBorrowings].some(t=>t.pool!==target.pool))throw Error('Aave campaign pool mismatch');
 return {...rules,pool:target.pool,target,offsets,excludedBorrowings};
}
