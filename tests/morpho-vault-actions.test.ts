import {expect,it,vi} from 'vitest';
import {decodeFunctionData,encodeFunctionResult,zeroAddress,type Address} from 'viem';
import {readVaultActionSnapshot,quoteVaultAction,vaultActionIdentity} from '../server/morpho-vault-actions';
import {vaultActionAbi,vaultBundleAbi,vaultDeployments,buildVaultAction,parseVaultPage,vaultPageHref,UINT256_MAX} from '../src/morpho-vault-actions';
import {validateVaultQuote,sendVaultTransaction,checkWalletContext,type VaultWalletProvider} from '../src/vault-wallet';
import type {ChainClient} from '../server/rpc';
const vault='0xF03F45AFB809412649Bfb879105517e39e28d406',account='0x5929D94eb4C41D91955154465a58a531Ad4CF7b8',asset='0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const d=vaultDeployments.ethereum!;
function fixture(version:1|2=1,options:{denied?:boolean;unregistered?:boolean;cap?:bigint;allowance?:bigint}={}){
 const calls:any[]=[];
 const c={getChainId:async()=>1,getBlockNumber:async()=>100n,getBlock:async(q:any)=>{calls.push(q);return {timestamp:1000n};},getCode:async(q:any)=>{calls.push(q);return '0x6001';},readContract:vi.fn(async({address,functionName,args,blockNumber}:any)=>{
  calls.push({blockNumber,functionName});
  if(functionName==='isMetaMorpho')return !options.unregistered&&version===1&&address===d.v1[0];
  if(functionName==='isVaultV2')return !options.unregistered&&version===2;
  if(functionName==='adaptersLength')return 0n;if(functionName==='liquidityAdapter')return zeroAddress;
  if(functionName==='asset')return asset;if(functionName==='name')return 'Sberex USDC';if(functionName==='symbol')return 'USDC';
  if(functionName==='owner'||functionName==='curator')return account;
  if(functionName==='decimals')return address===vault?18:6;
  if(functionName==='totalAssets')return 1000000000n;if(functionName==='totalSupply')return 1000n*10n**18n;
  if(functionName==='balanceOf')return address===vault?10n**20n:100000000n;
  if(functionName==='convertToAssets')return args[0]/10n**12n;
  if(functionName==='maxDeposit')return options.cap??1000000000n;if(functionName==='maxWithdraw')return 100000000n;
  if(functionName.startsWith('can'))return !options.denied;
  if(functionName==='previewDeposit'||functionName==='previewWithdraw')return args[0]*10n**12n;
  if(functionName==='allowance')return options.allowance??0n;
  throw Error('Unexpected read');
 })} as unknown as ChainClient;
 return {c,calls};
}
it('verifies the registered vault and true asset on one block, independent of listed-vault APIs',async()=>{
 const f=fixture(),s=await readVaultActionSnapshot('ethereum',vault,account,f.c,false);
 expect(s).toMatchObject({version:1,asset,symbol:'USDC',decimals:6,walletAssets:'100000000',userAssets:'100000000'});
 expect(f.calls.every(c=>c.blockNumber===100n)).toBe(true);
 await expect(readVaultActionSnapshot('ethereum',vault,account,fixture(1,{unregistered:true}).c,false)).rejects.toThrow('official Morpho factory');
});
it('uses V2 gates instead of its deliberately zero ERC4626 maximum functions',async()=>{
 const f=fixture(2,{cap:0n}),s=await readVaultActionSnapshot('ethereum',vault,account,f.c,false);
 expect(s).toMatchObject({version:2,maxDeposit:null,maxWithdraw:null,depositAllowed:true,withdrawAllowed:true});
 expect(f.calls.some(c=>c.functionName==='maxDeposit'||c.functionName==='maxWithdraw')).toBe(false);
 const q=await quoteVaultAction('ethereum',vault,{account,amount:'1000000',mode:'deposit',slippageBps:50},f.c);expect(q.assets).toBe('1000000');
 await expect(quoteVaultAction('ethereum',vault,{account,amount:'1000000',mode:'deposit',slippageBps:50},fixture(2,{denied:true}).c)).rejects.toThrow('permissions');
});
it('enforces integer token units, balance/capacity and bounded slippage',async()=>{
 for(const amount of ['0','-1','1.1','1e6',String(UINT256_MAX+1n)])await expect(quoteVaultAction('ethereum',vault,{account,amount,mode:'deposit',slippageBps:50},fixture().c)).rejects.toThrow();
 await expect(quoteVaultAction('ethereum',vault,{account,amount:'100000001',mode:'deposit',slippageBps:50},fixture().c)).rejects.toThrow('balance');
 await expect(quoteVaultAction('ethereum',vault,{account,amount:'1',mode:'deposit',slippageBps:101},fixture().c)).rejects.toThrow('slippage');
 await expect(quoteVaultAction('ethereum',vault,{account,amount:'1',mode:'deposit',slippageBps:50},fixture(1,{cap:0n}).c)).rejects.toThrow('capacity');
});
it('builds zero-fee deposits with on-chain share-price protection and withdrawals bounded by exact share approvals',async()=>{
 const input={account,amount:'1000000',mode:'deposit',slippageBps:50};const deposit=await quoteVaultAction('ethereum',vault,input,fixture().c);
 validateVaultQuote(deposit,'ethereum',vault,account);const tx=buildVaultAction(deposit),decoded=decodeFunctionData({abi:vaultBundleAbi,data:tx.data});
 expect(tx.to).toBe(d.bundle);expect(tx.from).toBe(account);expect(tx.value).toBe('0x0');expect(decoded.functionName).toBe('vaultBundlesV1Deposit');
 expect(decoded.args?.[0]).toBe(vault);expect(decoded.args?.[4]).toBe(0n);expect(decoded.args?.[5]).toBe(zeroAddress);expect(deposit.approvalToken).toBe(asset);expect(deposit.approvalAmount).toBe('1000000');
 const withdraw=await quoteVaultAction('ethereum',vault,{...input,mode:'withdraw'},fixture().c);validateVaultQuote(withdraw,'ethereum',vault,account);
 expect(BigInt(withdraw.approvalAmount)).toBe(1005000000000000000n);expect(withdraw.approvalToken).toBe(vault);
 expect(decodeFunctionData({abi:vaultBundleAbi,data:buildVaultAction(withdraw).data}).functionName).toBe('vaultBundlesV1Withdraw');
 for(const change of [{approvalToken:account},{approvalAmount:String(UINT256_MAX)},{limitShares:'1'},{snapshot:{...deposit.snapshot,account:asset}},{snapshot:{...deposit.snapshot,bundle:account}}])expect(()=>validateVaultQuote({...deposit,...change} as any,'ethereum',vault,account)).toThrow();
});
function providerFor(q:Awaited<ReturnType<typeof quoteVaultAction>>,options:{reject?:boolean;failSimulation?:boolean;allowance?:bigint;changedAccount?:boolean}={}){
 const requests:any[]=[];
 const provider:VaultWalletProvider={request:async args=>{
  requests.push(args);
  if(args.method==='eth_chainId')return '0x1';if(args.method==='eth_accounts')return [options.changedAccount?asset:account];
  if(args.method==='eth_getBlockByNumber')return {number:'0x64',timestamp:'0x3e8',hash:`0x${'1'.repeat(64)}`,transactions:[],gasLimit:'0x1c9c380',gasUsed:'0x0',baseFeePerGas:'0x1'};
  if(args.method==='eth_getCode')return '0x6001';
  if(args.method==='eth_call'){
   const tx=args.params[0];if(tx.to.toLowerCase()===d.bundle.toLowerCase()){if(options.failSimulation)throw Error('revert');return '0x';}
   const decoded=decodeFunctionData({abi:vaultActionAbi,data:tx.data});let result:any;
   if(decoded.functionName==='isMetaMorpho'||decoded.functionName==='isVaultV2')result=true;
   if(decoded.functionName==='asset')result=asset;if(decoded.functionName==='decimals')result=tx.to.toLowerCase()===vault.toLowerCase()?18:6;
   if(decoded.functionName==='allowance')result=options.allowance??BigInt(q.approvalAmount);
   if(decoded.functionName==='approve')result=true;
   return encodeFunctionResult({abi:vaultActionAbi,functionName:decoded.functionName,result});
  }
  if(args.method==='eth_sendTransaction'){if(options.reject)throw {code:4001};return `0x${'2'.repeat(64)}`;}
  throw Error('Unexpected wallet method '+args.method);
 }};return {provider,requests};
}
it('simulates exact calldata before requesting a signature and never sends after simulation failure or an account change',async()=>{
 const q=await quoteVaultAction('ethereum',vault,{account,amount:'1000000',mode:'deposit',slippageBps:50},fixture().c),f=providerFor(q);
 await sendVaultTransaction(f.provider,q,'action');const send=f.requests.findIndex(r=>r.method==='eth_sendTransaction'),simulation=f.requests.findIndex(r=>r.method==='eth_call'&&r.params[0].to.toLowerCase()===d.bundle.toLowerCase());
 expect(f.requests[send].params[0].chainId).toBe('0x1');expect(simulation).toBeLessThan(send);expect(f.requests[simulation].params[0]).toEqual(f.requests[send].params[0]);
 for(const options of [{failSimulation:true},{changedAccount:true}]){const g=providerFor(q,options);await expect(sendVaultTransaction(g.provider,q,'action')).rejects.toThrow();expect(g.requests.some(r=>r.method==='eth_sendTransaction')).toBe(false);}
 const rejected=providerFor(q,{reject:true});await expect(sendVaultTransaction(rejected.provider,q,'action')).rejects.toMatchObject({code:4001});
});
it('requires exact bounded allowances, resets an oversized approval, and never signs a blanket approval',async()=>{
 const q=await quoteVaultAction('ethereum',vault,{account,amount:'1000000',mode:'withdraw',slippageBps:50},fixture().c);
 const largeQuote={...q,allowance:String(UINT256_MAX)};const large=providerFor(largeQuote,{allowance:UINT256_MAX});await expect(sendVaultTransaction(large.provider,q,'action')).rejects.toThrow('exact approval');
 await sendVaultTransaction(large.provider,largeQuote,'approval');const tx=large.requests.find(r=>r.method==='eth_sendTransaction').params[0];expect(decodeFunctionData({abi:vaultActionAbi,data:tx.data}).args?.[1]).toBe(0n);
 const small=providerFor(q,{allowance:0n});await sendVaultTransaction(small.provider,q,'approval');expect(decodeFunctionData({abi:vaultActionAbi,data:small.requests.find(r=>r.method==='eth_sendTransaction').params[0].data}).args?.[1]).toBe(BigInt(q.approvalAmount));
});
it('keeps standalone pages compatible with GitHub Pages paths and rejects malformed identities',()=>{
 const href=vaultPageHref('ethereum',vault,'/DeFiMon/');expect(href.startsWith('/DeFiMon/?page=')).toBe(true);expect(parseVaultPage(href.slice(href.indexOf('?')))).toMatchObject({network:'ethereum',vault});
 for(const input of ['?page=morpho-vault&network=bsc&vault='+vault,'?page=morpho-vault&network=ethereum&vault='+zeroAddress])expect(()=>parseVaultPage(input)).toThrow();
 expect(()=>vaultActionIdentity('ethereum',vault,'bad')).toThrow();
});
