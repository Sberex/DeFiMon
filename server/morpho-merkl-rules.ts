import {encodeAbiParameters,keccak256,parseAbiParameters,type Address} from 'viem';
import type {MerklOpportunity,MerklMorphoCollateralRules} from '../src/types.js';
import type {ChainClient} from './rpc.js';
import {morphoCoreAbi} from './abis/morpho.js';
const addr=(value:unknown):string=>{if(typeof value!=='string'||!/^0x[\da-f]{40}$/i.test(value)||/^0x0{40}$/i.test(value))throw Error('Invalid Morpho campaign token');return value.toLowerCase();};
export const isMorphoCollateral=(o:MerklOpportunity)=>o.protocol==='morpho'&&o.type==='MORPHOCOLLATERAL'&&o.action==='BORROW';
export function parseMorphoCollateralRules(op:MerklOpportunity,p:Record<string,unknown>):MerklMorphoCollateralRules{
 const allowed=['LLTV','hooks','market','duration','blacklist','loanToken','whitelist','forwarders','targetToken','forwardingList','collateralToken','symbolLoanToken','decimalsLoanToken','forwardingEnabled','symbolRewardToken','symbolTargetToken','decimalsRewardToken','decimalsTargetToken','symbolCollateralToken','computeScoreParameters','decimalsCollateralToken','distributionMethodParameters'];
 if(Object.keys(p).some(k=>!allowed.includes(k)))throw Error('Unsupported Morpho campaign condition');
 if(typeof p.market!=='string'||!/^0x[\da-f]{64}$/i.test(p.market))throw Error('Missing full Morpho market ID');
 const market=p.market.toLowerCase(),collateral=addr(p.collateralToken),loan=addr(p.loanToken);
 if(addr(p.targetToken)!==collateral||op.tokens.length!==1||op.tokens[0].toLowerCase()!==collateral||addr(op.identifier)!==market.slice(0,42))throw Error('Morpho campaign identity mismatch');
 if(typeof p.LLTV!=='string'||!/^\d{1,19}$/.test(p.LLTV)||BigInt(p.LLTV)<=0n||BigInt(p.LLTV)>10n**18n)throw Error('Invalid Morpho campaign LLTV');
 return {kind:'morpho-collateral',market,collateral,loan,lltv:String(BigInt(p.LLTV))};
}
export async function verifyMorphoCollateralRules(rules:MerklMorphoCollateralRules,client:ChainClient,chainId:number,core:Address,blockNumber?:bigint):Promise<MerklMorphoCollateralRules>{
 if(await client.getChainId()!==chainId)throw Error('Wrong Morpho reward network');
 const block=blockNumber??await client.getBlockNumber();
 const p=await client.readContract({address:core,abi:morphoCoreAbi,functionName:'idToMarketParams',args:[rules.market as `0x${string}`],blockNumber:block});
 const hash=keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'),[p.loanToken,p.collateralToken,p.oracle,p.irm,p.lltv]));
 if(hash!==rules.market||p.loanToken.toLowerCase()!==rules.loan||p.collateralToken.toLowerCase()!==rules.collateral||p.lltv!==BigInt(rules.lltv))throw Error('Native Morpho campaign market mismatch');
 return {...rules,core:core.toLowerCase()};
}
