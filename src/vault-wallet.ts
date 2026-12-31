import { createPublicClient, custom, encodeFunctionData, isAddress, type Address, type Hex } from 'viem';
import { vaultActionAbi, vaultDeployments, verifyVaultV2Adapters, buildVaultAction, rawUint,ceilDiv,RAY,UINT256_MAX,type VaultActionQuote } from './morpho-vault-actions';
import { networkExplorers, networkNames } from './networks';
import type { NetworkId } from './types';
export interface VaultWalletProvider {request(args:{method:string;params?:any}):Promise<any>;on?:(event:string,listener:(value:any)=>void)=>void;removeListener?:(event:string,listener:(value:any)=>void)=>void}
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
export async function checkWalletContext(provider:VaultWalletProvider,network:NetworkId,account:Address) {
 const [chain,accounts]=await Promise.all([provider.request({method:'eth_chainId'}),provider.request({method:'eth_accounts'})]);
 if(Number(chain)!==vaultDeployments[network]?.chainId||!Array.isArray(accounts)||!accounts[0]||!same(accounts[0],account))throw Error('Wallet changed. Connect the intended account and network, then review again.');
}
/** What a wallet that does not have a network yet needs to add it: the network's own coin and a public node, the one of its makers where there is one. Every wallet has Ethereum. */
export const walletNetworks:Partial<Record<NetworkId,{coin:string;node:string}>>={
 arbitrum:{coin:'ETH',node:'https://arb1.arbitrum.io/rpc'},base:{coin:'ETH',node:'https://mainnet.base.org'},arc:{coin:'USDC',node:'https://rpc.mainnet.arc.io'},monad:{coin:'MON',node:'https://rpc.monad.xyz'},
 avalanche:{coin:'AVAX',node:'https://api.avax.network/ext/bc/C/rpc'},hyperevm:{coin:'HYPE',node:'https://rpc.hyperliquid.xyz/evm'},robinhood:{coin:'ETH',node:'https://rpc.mainnet.chain.robinhood.com'},
 polygon:{coin:'POL',node:'https://polygon.drpc.org'},optimism:{coin:'ETH',node:'https://mainnet.optimism.io'},
};
/** The wallet does not know the network. MetaMask's phone app puts this code inside another error, and some wallets only say it in words. */
const unknownNetwork=(e:unknown)=>{const v=e as {code?:number;message?:string;data?:{originalError?:{code?:number}}}|null;return v?.code===4902||v?.data?.originalError?.code===4902||/unrecognized chain|not (?:been )?added|wallet_addEthereumChain/i.test(v?.message??'');};
/** Puts the wallet on the vault's network, and asks it to add that network when it does not have it. The person agrees to both in the wallet. */
export async function changeWalletNetwork(provider:VaultWalletProvider,network:NetworkId,pause=250) {
 const chain=vaultDeployments[network]!.chainId,chainId=`0x${chain.toString(16)}`,there=async()=>Number(await provider.request({method:'eth_chainId'}))===chain;
 if(await there())return;
 const change=()=>provider.request({method:'wallet_switchEthereumChain',params:[{chainId}]});
 try{await change();}
 catch(e){
  const add=walletNetworks[network];if(!add||!unknownNetwork(e))throw e;
  const name=networkNames[network];await provider.request({method:'wallet_addEthereumChain',params:[{chainId,chainName:name,nativeCurrency:{name:add.coin,symbol:add.coin,decimals:18},rpcUrls:[add.node],blockExplorerUrls:[networkExplorers[name]]}]});
  if(!await there())await change();
 }
 // Some phone wallets answer before they have changed.
 for(let tries=0;tries<8&&!await there();tries++)await new Promise(r=>setTimeout(r,pause));
 if(!await there())throw Error('The wallet stayed on another network.');
}
export function validateVaultQuote(q:VaultActionQuote,network:NetworkId,vault:Address,account:Address) {
 const s=q.snapshot,d=vaultDeployments[network];
 if(!s||!d||s.network!==network||s.chainId!==d.chainId||!same(s.vault,vault)||!same(s.account,account)||!same(s.bundle,d.bundle)||![1,2].includes(s.version)||!(s.version===1?d.v1.some(f=>same(f,s.factory)):same(s.factory,d.v2))||!isAddress(s.asset,{strict:false})||!Number.isInteger(s.decimals)||s.decimals<0||s.decimals>36||!Number.isInteger(s.shareDecimals)||s.shareDecimals<0||s.shareDecimals>36||!['deposit','withdraw'].includes(q.mode)||!Number.isInteger(q.slippageBps)||q.slippageBps<0||q.slippageBps>100||q.deadline!==s.timestamp+300)throw Error('Transaction quote identity could not be verified.');
 rawUint(q.allowance);
 const assets=rawUint(q.assets),preview=rawUint(q.previewShares),limit=rawUint(q.limitShares),price=rawUint(q.maxSharePriceE27),approval=rawUint(q.approvalAmount);
 if(!assets||!preview||!limit||approval>=UINT256_MAX)throw Error('Invalid transaction amounts.');
 if(q.mode==='deposit'){
  const expectedPrice=ceilDiv(assets*RAY,preview)*BigInt(10000+q.slippageBps)/10000n;
  if(!same(q.approvalToken,s.asset)||approval!==assets||price!==expectedPrice||limit!==ceilDiv(assets*RAY,price)||assets>rawUint(s.walletAssets)||!s.depositAllowed)throw Error('Deposit quote bounds changed.');
 }else{
  const max=ceilDiv(preview*BigInt(10000+q.slippageBps),10000n),shares=rawUint(s.shares),expected=max>shares?shares:max;
  if(!same(q.approvalToken,s.vault)||approval!==limit||limit!==expected||preview>limit||assets>rawUint(s.userAssets)||!s.withdrawAllowed)throw Error('Withdrawal quote bounds changed.');
 }
 return q;
}
export async function verifyWalletVault(provider:VaultWalletProvider,q:VaultActionQuote) {
 const s=q.snapshot,d=vaultDeployments[s.network]!;await checkWalletContext(provider,s.network,s.account);
 const client=createPublicClient({transport:custom(provider as any)}),block=await client.getBlock();
 if(BigInt(q.deadline)<=block.timestamp||BigInt(q.deadline)>block.timestamp+360n)throw Error('This quote has expired. Review again.');
 const [registered,asset,decimals,shareDecimals,code]=await Promise.all([
  client.readContract({address:s.factory,abi:vaultActionAbi,functionName:s.version===1?'isMetaMorpho':'isVaultV2',args:[s.vault]}),
  client.readContract({address:s.vault,abi:vaultActionAbi,functionName:'asset'}),
  client.readContract({address:s.asset,abi:vaultActionAbi,functionName:'decimals'}),client.readContract({address:s.vault,abi:vaultActionAbi,functionName:'decimals'}),client.getCode({address:d.bundle}),
 ]);
 if(!registered||!same(asset,s.asset)||decimals!==s.decimals||shareDecimals!==s.shareDecimals||!code||code==='0x')throw Error('The connected wallet could not verify this vault and asset.');
 if(s.version===2)await verifyVaultV2Adapters(s.network,s.vault,(address,functionName,args=[])=>client.readContract({address,abi:vaultActionAbi,functionName,args} as any));
 return client;
}
export async function sendVaultTransaction(provider:VaultWalletProvider,q:VaultActionQuote,kind:'approval'|'action') {
 validateVaultQuote(q,q.snapshot.network,q.snapshot.vault,q.snapshot.account);
 const client=await verifyWalletVault(provider,q),s=q.snapshot;
 const allowance=await client.readContract({address:q.approvalToken,abi:vaultActionAbi,functionName:'allowance',args:[s.account,s.bundle]});
 let tx:{from:Address;to:Address;data:Hex;value:'0x0'};
 if(kind==='approval'){
  if(allowance!==rawUint(q.allowance))throw Error('The exact approval changed. Review again before continuing.');
  const amount=allowance===0n?rawUint(q.approvalAmount):0n;
  if(allowance===rawUint(q.approvalAmount))throw Error('Approval is already sufficient. Review a fresh quote.');
  tx={from:s.account,to:q.approvalToken,data:encodeFunctionData({abi:vaultActionAbi,functionName:'approve',args:[s.bundle,amount]}),value:'0x0'};
 }else{
  // Never accept a pre-existing unlimited/oversized allowance for bounded withdrawals.
  if(allowance!==rawUint(q.approvalAmount))throw Error('The exact approval changed. Review again before continuing.');
  tx=buildVaultAction(q);
 }
 // Bind the request to this chain even if the wallet switches while its prompt is open.
 Object.assign(tx,{chainId:`0x${s.chainId.toString(16)}`});
 await checkWalletContext(provider,s.network,s.account);
 const result=await provider.request({method:'eth_call',params:[tx,'latest']});
 if(kind==='approval'&&result==='0x'+'0'.repeat(64))throw Error('Token approval simulation returned false.');
 // Simulate with the same sender, recipient, amount and calldata as the signing request.
 await checkWalletContext(provider,s.network,s.account);
 const hash=await provider.request({method:'eth_sendTransaction',params:[tx]});
 if(typeof hash!=='string'||!/^0x[\da-f]{64}$/i.test(hash))throw Error('The wallet did not return a transaction hash. Check wallet activity before retrying.');
 return {hash:hash as Hex,client};
}
export function vaultWalletError(e:unknown) {
 const err=e as {code?:number;message?:string;cause?:{code?:number}};
 if(err.code===4001||err.cause?.code===4001)return 'Request cancelled in the wallet. No new transaction was submitted.';
 if(err.code===4902)return 'Add this network in your wallet, then connect again.';
 if(err.message&&/^(Wallet changed|This quote|The connected wallet|Approval is already|The exact approval|Token approval simulation|The wallet did not|Transaction quote|Invalid transaction|Deposit quote|Withdrawal quote)/.test(err.message))return err.message;
 return 'The wallet or contract simulation could not complete. Check the selected account, network, balance and vault permissions, then refresh and review again.';
}
