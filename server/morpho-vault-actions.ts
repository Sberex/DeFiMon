import { getAddress, isAddress, zeroAddress, type Address } from 'viem';
import { vaultDeployments,vaultActionAbi,verifyVaultV2Adapters,rawUint,ceilDiv,RAY,UINT256_MAX,type VaultActionSnapshot,type VaultActionQuote } from '../src/morpho-vault-actions.js';
import type { NetworkId } from '../src/types.js';
import { makeClient,type ChainClient } from './rpc.js';
import { createMorphoRates } from './morpho-rates.js';
import { networks } from './networks.js';
export class VaultActionError extends Error {}
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export function vaultActionIdentity(network:unknown,vault:unknown,account:unknown=zeroAddress) {
 if(typeof network!=='string'||!vaultDeployments[network as NetworkId]||typeof vault!=='string'||!isAddress(vault,{strict:false})||same(vault,zeroAddress)||typeof account!=='string'||!isAddress(account,{strict:false}))throw new VaultActionError('Choose a supported network, vault and wallet address.');
 return {network:network as NetworkId,vault:getAddress(vault.toLowerCase()),account:getAddress(account.toLowerCase())};
}
export async function readVaultActionSnapshot(network:NetworkId,vault:Address,account:Address=zeroAddress,client:ChainClient=makeClient(network),withRate=true):Promise<VaultActionSnapshot> {
 const d=vaultDeployments[network]!;
 if(await client.getChainId()!==d.chainId)throw new VaultActionError('The provider is connected to the wrong chain.');
 const block=await client.getBlockNumber(),snapshot=await client.getBlock({blockNumber:block});
 const read=(address:Address,functionName:any,args:any[]=[])=>client.readContract({address,abi:vaultActionAbi,functionName,args,blockNumber:block} as any) as Promise<any>;
 const factories=[...d.v1.map(address=>({address,version:1 as const})),{address:d.v2,version:2 as const}];
 const registrations=await Promise.all(factories.map(async f=>{try{return await read(f.address,f.version===1?'isMetaMorpho':'isVaultV2',[vault])?f:null;}catch{return null;}}));
 const matches=registrations.filter((r):r is NonNullable<typeof r>=>r!==null);
 if(matches.length!==1)throw new VaultActionError('This vault could not be verified against a supported official Morpho factory. Transactions are disabled.');
 const {address:factory,version}=matches[0];
 const [code,asset,name,totalAssets,totalSupply,shareDecimals,owner,curator]=await Promise.all([client.getCode({address:d.bundle,blockNumber:block}),read(vault,'asset'),read(vault,'name'),read(vault,'totalAssets'),read(vault,'totalSupply'),read(vault,'decimals'),read(vault,'owner'),read(vault,'curator')]);
 if(!code||code==='0x'||!isAddress(asset,{strict:false})||same(asset,zeroAddress)||typeof name!=='string'||name.length>256||!Number.isInteger(shareDecimals)||shareDecimals<0||shareDecimals>36)throw new VaultActionError('Vault identity or transaction bundle could not be verified.');
 const [symbol,decimals,shares,walletAssets]=await Promise.all([read(asset,'symbol'),read(asset,'decimals'),read(vault,'balanceOf',[account]),read(asset,'balanceOf',[account])]);
 if(typeof symbol!=='string'||!symbol.length||symbol.length>128||!Number.isInteger(decimals)||decimals<0||decimals>36)throw new VaultActionError('The vault asset metadata could not be verified.');
 const userAssets=shares>0n?await read(vault,'convertToAssets',[shares]):0n;
 let maxDeposit:bigint|null=null,maxWithdraw:bigint|null=null,depositAllowed=true,withdrawAllowed=true;
 if(version===1){[maxDeposit,maxWithdraw]=await Promise.all([read(vault,'maxDeposit',[account]),read(vault,'maxWithdraw',[account])]);depositAllowed=maxDeposit!>0n;withdrawAllowed=maxWithdraw!>0n;}
 else {
  try{await verifyVaultV2Adapters(network,vault,read);}catch{throw new VaultActionError('This Vault V2 adapter configuration is not supported by the verified transaction bundle.');}
  const [receiveShares,sendAssets,sendShares,receiveAssets]=await Promise.all([read(vault,'canReceiveShares',[account]),read(vault,'canSendAssets',[d.bundle]),read(vault,'canSendShares',[account]),read(vault,'canReceiveAssets',[d.bundle])]);
  depositAllowed=receiveShares&&sendAssets;withdrawAllowed=sendShares&&receiveAssets;
 }
 let apr:number|null=null,rateNote='Current vault APR unavailable.';
 if(withRate)try{const q=await createMorphoRates(client,block,networks[network].morphoBlue).vault(vault,version,asset);apr=q.apr;rateNote=q.note;}catch{/* Transaction availability does not depend on a yield quote. */}
 for(const value of [totalAssets,totalSupply,shares,userAssets,walletAssets,...[maxDeposit,maxWithdraw].filter((v):v is bigint=>v!==null)])if(typeof value!=='bigint'||value<0n||value>UINT256_MAX)throw new VaultActionError('Vault accounting could not be verified.');
 return {network,chainId:d.chainId,vault,version,factory,bundle:d.bundle,name,asset,symbol,decimals,shareDecimals,owner,curator,block:String(block),timestamp:Number(snapshot.timestamp),account,totalAssets:String(totalAssets),totalSupply:String(totalSupply),shares:String(shares),userAssets:String(userAssets),walletAssets:String(walletAssets),maxDeposit:maxDeposit===null?null:String(maxDeposit),maxWithdraw:maxWithdraw===null?null:String(maxWithdraw),depositAllowed,withdrawAllowed,apr,rateNote};
}
export async function quoteVaultAction(network:NetworkId,vault:Address,input:unknown,client?:ChainClient):Promise<VaultActionQuote> {
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='account,amount,mode,slippageBps')throw new VaultActionError('Provide a wallet, action, amount and slippage.');
 const q=input as {account:string;amount:string;mode:'deposit'|'withdraw';slippageBps:number};
 const {account}=vaultActionIdentity(network,vault,q.account);
 if(same(account,zeroAddress)||!['deposit','withdraw'].includes(q.mode)||!Number.isInteger(q.slippageBps)||q.slippageBps<0||q.slippageBps>100)throw new VaultActionError('Choose Deposit or Withdraw with slippage between 0% and 1%.');
 let assets:bigint;try{assets=rawUint(q.amount);if(assets===0n)throw Error();}catch{throw new VaultActionError('Enter a positive amount in the vault asset’s units.');}
 client ??= makeClient(network);
 const s=await readVaultActionSnapshot(network,vault,account,client,false),block=BigInt(s.block);
 const read=(address:Address,functionName:any,args:any[]=[])=>client!.readContract({address,abi:vaultActionAbi,functionName,args,blockNumber:block} as any) as Promise<any>;
 if(q.mode==='deposit'&&(!s.depositAllowed||assets>BigInt(s.walletAssets)||(s.version===1&&assets>BigInt(s.maxDeposit!))))throw new VaultActionError('The deposit exceeds the wallet balance or this vault’s on-chain deposit permissions/capacity.');
 if(q.mode==='withdraw'&&(!s.withdrawAllowed||assets>BigInt(s.userAssets)||(s.version===1&&assets>BigInt(s.maxWithdraw!))))throw new VaultActionError('The withdrawal exceeds owned assets, available liquidity or on-chain withdrawal permissions.');
 const preview:bigint=await read(vault,q.mode==='deposit'?'previewDeposit':'previewWithdraw',[assets]);
 if(preview<=0n||preview>UINT256_MAX)throw new VaultActionError('The amount produces an invalid or zero-share quote.');
 const maxSharePrice=q.mode==='deposit'?ceilDiv(assets*RAY,preview)*BigInt(10000+q.slippageBps)/10000n:0n;
 const limitShares=q.mode==='deposit'?ceilDiv(assets*RAY,maxSharePrice):(ceilDiv(preview*BigInt(10000+q.slippageBps),10000n)>BigInt(s.shares)?BigInt(s.shares):ceilDiv(preview*BigInt(10000+q.slippageBps),10000n));
 if(q.mode==='withdraw'&&preview>limitShares)throw new VaultActionError('The withdrawal needs more shares than this wallet owns.');
 const approvalToken=q.mode==='deposit'?s.asset:vault,approvalAmount=q.mode==='deposit'?assets:limitShares;
 // Exact share allowance enforces the withdrawal's maximum share burn atomically.
 if(approvalAmount>=UINT256_MAX||limitShares<=0n||maxSharePrice>UINT256_MAX)throw new VaultActionError('The transaction exceeds supported allowance limits.');
 const allowance:bigint=await read(approvalToken,'allowance',[account,s.bundle]);
 return {snapshot:s,mode:q.mode,assets:String(assets),previewShares:String(preview),limitShares:String(limitShares),maxSharePriceE27:String(maxSharePrice),deadline:s.timestamp+300,approvalToken,approvalAmount:String(approvalAmount),allowance:String(allowance),slippageBps:q.slippageBps};
}
