import 'dotenv/config';
import {spawn} from 'node:child_process';
import {createPublicClient,createWalletClient,http,parseAbi,formatUnits} from 'viem';
import {EnvHttpProxyAgent,setGlobalDispatcher} from 'undici';
import {makeClient} from '../server/rpc.js';
import {readVaultActionSnapshot,quoteVaultAction} from '../server/morpho-vault-actions.js';
import {sendVaultTransaction} from '../src/vault-wallet.js';
import type {ChainClient} from '../server/rpc.js';
setGlobalDispatcher(new EnvHttpProxyAgent());
async function main(){
const forkUrl=process.env.ETHEREUM_RPC_URL;if(!forkUrl)throw Error('Missing configured archive-capable provider');
const anchor=await makeClient('ethereum').getBlockNumber();
const child=spawn(process.env.ANVIL_PATH??'anvil',['--host','127.0.0.1','--port','18545','--chain-id','1','--fork-url',forkUrl,'--fork-block-number',String(anchor),'--silent'],{stdio:'ignore'});
let startupFailed=false;child.on('error',()=>{startupFailed=true;});
const endpoint='http://127.0.0.1:18545',client=createPublicClient({transport:http(endpoint),cacheTime:0}),walletClient=createWalletClient({transport:http(endpoint),cacheTime:0});
const user='0x5929D94eb4C41D91955154465a58a531Ad4CF7b8',whale='0x37305B1cD40574E4C5Ce33f8e8306Be057fD7341',vault='0xF03F45AFB809412649Bfb879105517e39e28d406',asset='0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const abi=parseAbi(['function balanceOf(address) view returns(uint256)','function transfer(address,uint256) returns(bool)']);
const request=(method:string,params:any[]=[])=>client.request({method,params} as any);
try{
 let ready=false;
 for(let i=0;i<30;i++){if(startupFailed||child.exitCode!==null)throw Error('Local fork exited before startup');try{const v=await request('web3_clientVersion');if(typeof v==='string'&&v.toLowerCase().includes('anvil')){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,1000));}
 if(!ready)throw Error('Local fork could not start');
 // Never send mutation methods unless this is the explicit local Anvil endpoint.
 if(!endpoint.startsWith('http://127.0.0.1:')||!(String(await request('web3_clientVersion')).toLowerCase().includes('anvil')))throw Error('Fork identity mismatch');
 for(const a of [user,whale]){await request('anvil_impersonateAccount',[a]);await request('anvil_setBalance',[a,'0xde0b6b3a7640000']);}
 const funding=await walletClient.writeContract({address:asset,abi,functionName:'transfer',args:[user,10000000n],account:whale,chain:null});const fundingReceipt=await client.waitForTransactionReceipt({hash:funding});console.log('Fork funding status:',fundingReceipt.status);if(fundingReceipt.status!=='success')throw Error('Local fork funding failed');
 const initial=await client.readContract({address:asset,abi,functionName:'balanceOf',args:[user]});
 const provider={request:async({method,params}:any)=>method==='eth_accounts'?[user]:request(method,params)};
 const input={account:user,amount:'1000000',mode:'deposit',slippageBps:50};
 if(initial<1000000n)throw Error('Local fork funding balance is insufficient');
 let deposit=await quoteVaultAction('ethereum',vault,input,client as unknown as ChainClient);
 let tx=await sendVaultTransaction(provider,deposit,'approval');if((await client.waitForTransactionReceipt({hash:tx.hash})).status!=='success')throw Error('Deposit approval reverted');
 deposit=await quoteVaultAction('ethereum',vault,input,client as unknown as ChainClient);tx=await sendVaultTransaction(provider,deposit,'action');if((await client.waitForTransactionReceipt({hash:tx.hash})).status!=='success')throw Error('Deposit reverted');
 const afterDeposit=await readVaultActionSnapshot('ethereum',vault,user,client as unknown as ChainClient,false);
 if(BigInt(afterDeposit.walletAssets)!==initial-1000000n||BigInt(afterDeposit.shares)<=0n)throw Error('Deposit balances did not reconcile');
 let withdrawal=await quoteVaultAction('ethereum',vault,{...input,amount:'500000',mode:'withdraw'},client as unknown as ChainClient);
 tx=await sendVaultTransaction(provider,withdrawal,'approval');if((await client.waitForTransactionReceipt({hash:tx.hash})).status!=='success')throw Error('Share approval reverted');
 withdrawal=await quoteVaultAction('ethereum',vault,{...input,amount:'500000',mode:'withdraw'},client as unknown as ChainClient);tx=await sendVaultTransaction(provider,withdrawal,'action');if((await client.waitForTransactionReceipt({hash:tx.hash})).status!=='success')throw Error('Withdrawal reverted');
 const final=await readVaultActionSnapshot('ethereum',vault,user,client as unknown as ChainClient,false);
 if(BigInt(final.walletAssets)!==initial-500000n||BigInt(final.shares)>=BigInt(afterDeposit.shares))throw Error('Withdrawal balances did not reconcile');
 console.log(JSON.stringify({localForkOnly:true,anchor:String(anchor),vault,asset,deposit:'1 USDC',withdrawal:'0.5 USDC',depositedShares:afterDeposit.shares,remainingShares:final.shares,balanceReconciled:true,mainnetTransactions:0}));
}catch(error){console.error('Local fork test failed. Check Anvil, archive RPC connectivity, test funding and vault liquidity.');process.exitCode=1;}
finally{child.kill('SIGTERM');}

}
void main().catch(()=>{console.error('Local fork test could not start. Check Anvil and the configured Ethereum RPC. Provider details are not printed.');process.exitCode=1;});
