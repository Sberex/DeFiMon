import {useEffect,useRef,useState} from 'react';
import {formatUnits,parseUnits,getAddress,zeroAddress,type Address,type Hex} from 'viem';
import {apiUrl} from './api';
import {tellArrival} from './count-page';
import {networkNames,networkExplorers} from './networks';
import {parseVaultPage,vaultDeployments,vaultPageHref,type VaultActionSnapshot,type VaultActionQuote} from './morpho-vault-actions';
import {checkWalletContext,sendVaultTransaction,changeWalletNetwork,validateVaultQuote,vaultWalletError,type VaultWalletProvider} from './vault-wallet';
import {VaultWalletControl,type WalletChoice} from './VaultWalletControl';
import {useWalletChoices} from './wallet-choices';
import {useOwner,walletFetch} from './sign-in';
import {SignInButton} from './SignIn';
import {SIGN_IN_FIRST,SITE} from './site';
const number=(raw:string,decimals:number)=>new Intl.NumberFormat('en-US',{maximumFractionDigits:Math.min(8,decimals)}).format(Number(formatUnits(BigInt(raw),decimals)));
const short=(a:string)=>`${a.slice(0,6)}…${a.slice(-4)}`;
const same=(a:string,b:string)=>a.toLowerCase()===b.toLowerCase();
async function jsonResponse(response:Response) {const data=await response.json();if(!response.ok)throw Error(typeof data.error==='string'?data.error:'Vault data is unavailable.');return data;}
export function MorphoVaultPage(){
 let route:ReturnType<typeof parseVaultPage>=null,routeError='';try{route=parseVaultPage(window.location.search);}catch(e){routeError=(e as Error).message;}
 if(!route)return <main className="vault-action-page"><a href={import.meta.env.BASE_URL}>← Wallet overview</a><h1>Morpho vault</h1><p role="alert">{routeError||'Choose a Morpho vault from Wallet overview.'}</p></main>;
 return <VaultPage network={route.network} vault={route.vault}/>;
}
function VaultPage({network,vault}:NonNullable<ReturnType<typeof parseVaultPage>>){
 const choices=useWalletChoices(),[provider,setProvider]=useState<VaultWalletProvider|null>(null),[account,setAccount]=useState<Address|null>(null);
 const [connectedWallet,setConnectedWallet]=useState<WalletChoice|null>(null),[connecting,setConnecting]=useState(false);
 const openWallets=useRef<(()=>void)|null>(null),connectionAttempt=useRef(0),activeProvider=useRef<VaultWalletProvider|null>(null);
 const [snapshot,setSnapshot]=useState<VaultActionSnapshot|null>(null),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0),[error,setError]=useState('');
 const [mode,setMode]=useState<'deposit'|'withdraw'>('deposit'),[amount,setAmount]=useState(''),[slippage,setSlippage]=useState('0.5'),[quote,setQuote]=useState<VaultActionQuote|null>(null),[reviewing,setReviewing]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [transaction,setTransaction]=useState<{hash:Hex;status:'pending'|'success'|'reverted';kind:'approval'|'action'}|null>(null);
 const {signedIn}=useOwner(account),generation=useRef(0),mounted=useRef(true),chain=networkNames[network],d=vaultDeployments[network]!,explorer=networkExplorers[chain];
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;generation.current++;connectionAttempt.current++;};},[]);
 useEffect(()=>{if(!provider)return;
  const invalidate=()=>{generation.current++;setQuote(null);setSnapshot(null);};
  const accounts=(values:string[])=>{if(activeProvider.current!==provider)return;if(!values?.[0]){disconnect();return;}invalidate();setAmount('');try{setAccount(getAddress(values[0].toLowerCase()));}catch{disconnect();return;}setRefresh(n=>n+1);};
  // The wallet tells every change of network, also the one that this page asked for. Back on the vault's network the account is there again.
  const chains=async(id:unknown)=>{if(activeProvider.current!==provider)return;invalidate();setAmount('');
   if(Number(id)!==d.chainId){setMessage(`Your wallet is on another network. Switch it to ${chain} to go on.`);setAccount(null);return;}
   try{const [first]=await provider.request({method:'eth_accounts'}) as string[];if(activeProvider.current!==provider)return;if(!first){disconnect();return;}setAccount(getAddress(first.toLowerCase()));setMessage('');setRefresh(n=>n+1);}catch{disconnect();}};
  const disconnected=()=>{if(activeProvider.current===provider)disconnect();};
  provider.on?.('accountsChanged',accounts);provider.on?.('chainChanged',chains);provider.on?.('disconnect',disconnected);
  return()=>{provider.removeListener?.('accountsChanged',accounts);provider.removeListener?.('chainChanged',chains);provider.removeListener?.('disconnect',disconnected);};
 },[provider]);
 useEffect(()=>{const request=new AbortController();generation.current++;setQuote(null);setLoading(true);setError('');
  const path=`/api/morpho-vaults/${network}/${vault}${account?`?account=${account}`:''}`;if(account)tellArrival(account,'wallet');
  void (account?walletFetch(account,path,{signal:request.signal}):fetch(apiUrl(path),{signal:request.signal})).then(jsonResponse).then((s:VaultActionSnapshot)=>{if(s.network!==network||!same(s.vault,vault)||s.chainId!==d.chainId||!same(s.bundle,d.bundle))throw Error('The vault response did not match this page.');if(!request.signal.aborted)setSnapshot(s);}).catch(e=>{if(!request.signal.aborted){setSnapshot(null);setError(e.message==='Failed to fetch'?'Vault data could not be loaded. Retry shortly.':e.message);}}).finally(()=>{if(!request.signal.aborted)setLoading(false);});
  return()=>request.abort();
 },[network,vault,account,signedIn,refresh,d.chainId,d.bundle]);
 const invalidate=()=>{generation.current++;setQuote(null);setMessage('');setError('');};
 function cancelConnection(){connectionAttempt.current++;setConnecting(false);}
 function disconnect(){cancelConnection();activeProvider.current=null;generation.current++;setProvider(null);setAccount(null);setConnectedWallet(null);setSnapshot(null);setQuote(null);setAmount('');setError('');setMessage('Wallet disconnected.');}
 async function connect(choice:WalletChoice){
  const token=++connectionAttempt.current;setError('');setConnecting(true);invalidate();setAmount('');
  const current=()=>mounted.current&&token===connectionAttempt.current;
  try{
   const accounts=await choice.provider.request({method:'eth_requestAccounts'});if(!current())return false;if(!accounts?.[0])throw Error('No wallet account');
   try{await changeWalletNetwork(choice.provider,network);}catch(e){const code=(e as {code?:number})?.code;if(code===4001||code===-32002)throw e;throw Object.assign(Error('network'),{code:4902});}
   if(!current())return false;
   const a=getAddress(accounts[0].toLowerCase());await checkWalletContext(choice.provider,network,a);if(!current())return false;
   activeProvider.current=choice.provider;setProvider(choice.provider);setConnectedWallet(choice);setAccount(a);invalidate();setRefresh(n=>n+1);return true;
  }catch(e){if(!current())return false;const code=(e as {code?:number})?.code;throw Error(code===4001?'Connection declined in the wallet. You can try again.':code===-32002?'A connection request is already pending. Open your wallet to continue.':code===4902?`${choice.info.name} did not change to ${chain}. Change to it in the wallet and try again. If the wallet does not have ${chain}, choose another one.`:`Could not connect on ${chain}. Check your wallet and try again.`);}
  finally{if(current())setConnecting(false);}
 }
 async function review(){if(!provider||!account||!snapshot)return;setError('');setMessage('');setReviewing(true);setQuote(null);const token=++generation.current;
  try{
   if(!/^(?:\d+)(?:\.\d*)?$/.test(amount)||amount.replace(/\D/g,'').length>78||(amount.split('.')[1]?.length??0)>snapshot.decimals)throw Error(`Enter a positive ${snapshot.symbol} amount with at most ${snapshot.decimals} decimals.`);
   const assets=parseUnits(amount,snapshot.decimals);if(assets<=0n)throw Error('Enter an amount greater than zero.');
   if(!/^\d+(?:\.\d{1,2})?$/.test(slippage)||Number(slippage)>1)throw Error('Slippage must be between 0% and 1%, with up to two decimal places.');
   await checkWalletContext(provider,network,account);
   const response=await walletFetch(account,`/api/morpho-vaults/${network}/${vault}/quote`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({account,amount:String(assets),mode,slippageBps:Math.round(Number(slippage)*100)})});
   const result=validateVaultQuote(await jsonResponse(response),network,vault,account);
   if(result.assets!==String(assets)||result.mode!==mode||result.slippageBps!==Math.round(Number(slippage)*100))throw Error('The quote does not match the entered action.');
   if(generation.current===token&&mounted.current){setQuote(result);setSnapshot(result.snapshot);}
  }catch(e){if(generation.current===token&&mounted.current)setError(e instanceof Error&&/^(Enter |Slippage |The quote |The deposit |The withdrawal |The amount |A current |Choose |Vault |Sign in with this wallet)/.test(e.message)?e.message:vaultWalletError(e));}
  finally{if(mounted.current)setReviewing(false);}
 }
 async function execute(){if(!provider||!quote||busy||transaction?.status==='pending')return;setBusy(true);setError('');setMessage('');let sent=false;
  const kind=quote.allowance===quote.approvalAmount?'action':'approval';
  try{
   const {hash,client}=await sendVaultTransaction(provider,quote,kind);sent=true;setTransaction({hash,status:'pending',kind});setMessage('Transaction submitted. Waiting for confirmation…');
   const receipt=await client.waitForTransactionReceipt({hash,confirmations:1,timeout:120000});
   if(mounted.current){setTransaction({hash,status:receipt.status==='success'?'success':'reverted',kind});setQuote(null);setRefresh(n=>n+1);setMessage(receipt.status==='success'?(kind==='approval'?'Approval confirmed. Review again for a fresh transaction quote.':`${mode==='deposit'?'Deposit':'Withdrawal'} confirmed. Balances are refreshing.`):'Transaction reverted. Refresh balances and review again.');}
  }catch(e){if(mounted.current){setQuote(null);if(sent)setMessage('Confirmation is still pending. Check the transaction link or use Check confirmation before submitting another transaction.');else setError(vaultWalletError(e));}}
  finally{if(mounted.current)setBusy(false);}
 }
 async function checkConfirmation(){if(!transaction||!provider)return;setBusy(true);try{if(Number(await provider.request({method:'eth_chainId'}))!==d.chainId)throw Error('Wrong wallet network');const {createPublicClient,custom}=await import('viem');const c=createPublicClient({transport:custom(provider as any)});const r=await c.getTransactionReceipt({hash:transaction.hash});setTransaction({...transaction,status:r.status==='success'?'success':'reverted'});setMessage(r.status==='success'?'Transaction confirmed. Balances are refreshing.':'Transaction reverted. Review before retrying.');setQuote(null);setRefresh(n=>n+1);}catch{setMessage('Confirmation not found on this network yet. Check wallet activity and the transaction link before retrying.');}finally{setBusy(false);}}
 const pending=transaction?.status==='pending',disabled=busy||reviewing||pending||connecting;
 const walletMatches=!!account&&snapshot&&same(snapshot.account,account);
 const balance=snapshot&&walletMatches?BigInt(mode==='deposit'?snapshot.walletAssets:snapshot.userAssets):0n;
 const limit=snapshot?(mode==='deposit'?snapshot.maxDeposit:snapshot.maxWithdraw):null;
 // A zero deposit limit describes the vault, not the wallet's token balance.
 // Fill the balance so Max remains useful, while Review stays blocked below.
 const max=limit!==null&&!(mode==='deposit'&&BigInt(limit)===0n)&&BigInt(limit)<balance?BigInt(limit):balance;
 const actionAllowed=!!snapshot&&walletMatches&&(mode==='deposit'?snapshot.depositAllowed:snapshot.withdrawAllowed);
 const original=`https://app.morpho.org/${network}/${snapshot?.version===2?'vault-v2':'vault'}/${vault}`;
 const contractLink=(address:string,label=address)=><a href={`${explorer}/address/${address}`} target="_blank" rel="noreferrer">{label} ↗</a>;
 return <div className="vault-action-shell"><header><a className="brand" href={import.meta.env.BASE_URL}>DeFiMon</a><span className="vault-network-tag">{chain}</span><VaultWalletControl choices={choices} account={account} wallet={connectedWallet} chain={chain} explorer={explorer} disabled={busy||reviewing} pending={pending} onConnect={connect} onCancel={cancelConnection} onDisconnect={disconnect} page={`${SITE}${vaultPageHref(network,vault)}`} opener={openWallets}/></header>
  <main className="vault-action-page"><a className="vault-back" href={import.meta.env.BASE_URL}>← Wallet overview</a><div className="vault-page-heading"><div><p className="eyebrow">MORPHO VAULT {snapshot?.version??''}</p><h1>{snapshot?.name??'Morpho vault'}</h1><p>{snapshot?`${snapshot.symbol} · ${chain}`:chain} · {contractLink(vault,short(vault))}</p></div><a className="secondary" href={original} target="_blank" rel="noreferrer">View on Morpho ↗</a></div>
   <div className="vault-page-grid"><section className="vault-overview" aria-label="Vault overview"><div className="vault-page-metrics"><div><span>Total assets</span><strong>{snapshot?`${number(snapshot.totalAssets,snapshot.decimals)} ${snapshot.symbol}`:'—'}</strong></div><div><span>Supply APR</span><strong>{snapshot?.apr==null?'Unavailable':`${(snapshot.apr*100).toFixed(2)}%`}</strong></div><div><span>Your supplied assets</span><strong>{snapshot&&walletMatches?`${number(snapshot.userAssets,snapshot.decimals)} ${snapshot.symbol}`:'Connect wallet'}</strong></div></div>
    <section className="vault-detail-card"><h2>Vault details</h2>{snapshot?<dl><div><dt>Asset</dt><dd>{snapshot.symbol} {contractLink(snapshot.asset)}</dd></div><div><dt>Owner</dt><dd>{contractLink(snapshot.owner)}</dd></div><div><dt>Curator</dt><dd>{same(snapshot.curator,zeroAddress)?'Not assigned':contractLink(snapshot.curator)}</dd></div><div><dt>Version</dt><dd>Morpho Vault V{snapshot.version}</dd></div><div><dt>Factory</dt><dd>{contractLink(snapshot.factory)}</dd></div><div><dt>Snapshot</dt><dd>Block {snapshot.block} · {new Date(snapshot.timestamp*1000).toLocaleString()}</dd></div></dl>:<p>{loading?'Reading verified vault contracts…':'Vault metadata is unavailable.'}</p>}<button className="secondary" disabled={disabled||loading} onClick={()=>{invalidate();setRefresh(n=>n+1);}}>Refresh balances</button></section>
    <section className="vault-detail-card"><h2>How it works</h2><p>Deposit the vault’s underlying asset to receive vault shares. Withdraw assets against shares owned by your connected wallet.</p><p>Transactions use Morpho’s VaultBundlesV1 contract with zero referral fees. Deposit quotes enforce a maximum share price. Withdrawal approvals bound the number of shares that can be spent.</p><p>Vault allocation, fees, gates and available liquidity can change. A successful simulation is required before a transaction is submitted.</p>{snapshot?.version===2&&<p>Vault V2 reports zero for ERC-4626 maximum limits by design. This page checks gates and uses simulation; those zero values do not disable deposits.</p>}{snapshot&&<details><summary>Rate details</summary><p>{snapshot.rateNote}</p></details>}</section>
   </section><section className="vault-transaction-card" aria-label="Deposit and withdraw"><div className="vault-action-tabs" role="tablist" aria-label="Vault action">{(['deposit','withdraw'] as const).map(m=><button key={m} type="button" role="tab" aria-selected={mode===m} disabled={disabled} onClick={()=>{invalidate();setMode(m);setAmount('');}}>{m==='deposit'?'Deposit':'Withdraw'}</button>)}</div>
    <h2>{mode==='deposit'?'Deposit assets':'Withdraw assets'}</h2><p>{snapshot?.symbol??'Underlying asset'} on {chain}. Funds and shares belong to your connected wallet.</p>
    <label htmlFor="vault-amount">Amount ({snapshot?.symbol??'asset'})</label><div className="vault-amount-input"><input id="vault-amount" inputMode="decimal" placeholder="0.00" value={amount} disabled={disabled||!snapshot} onChange={e=>{invalidate();setAmount(e.target.value);}}/><button className="text-button" disabled={disabled||loading||!walletMatches} onClick={()=>{invalidate();setAmount(formatUnits(max,snapshot!.decimals));}}>Max</button></div><small className="vault-balance">{mode==='deposit'?'Wallet balance':'Your supplied assets'}: {snapshot&&walletMatches?`${number(mode==='deposit'?snapshot.walletAssets:snapshot.userAssets,snapshot.decimals)} ${snapshot.symbol}`:'Connect wallet'}</small>
    <label className="vault-slippage" htmlFor="vault-slippage">Slippage tolerance (%)<input id="vault-slippage" inputMode="decimal" value={slippage} disabled={disabled} onChange={e=>{invalidate();setSlippage(e.target.value);}}/></label>
    {snapshot&&walletMatches&&!actionAllowed&&<p className="notice">{mode==='deposit'&&snapshot.maxDeposit==='0'?`The vault reports a deposit capacity of 0 ${snapshot.symbol}. Max fills your wallet balance; deposits remain unavailable until the vault has on-chain deposit capacity.`:'The vault’s current on-chain permissions or available liquidity prevent this action.'}</p>}
    {!account?<><button className="vault-primary" disabled={disabled} onClick={()=>openWallets.current?.()}>Connect wallet to {mode}</button><p className="notice">Looking up a wallet in Wallet overview does not connect it here.</p></>:<button className="vault-primary" disabled={disabled||loading||!snapshot||!amount||!actionAllowed} onClick={()=>void review()}>{reviewing?'Loading quote…':`Review ${mode==='deposit'?'deposit':'withdrawal'}`}</button>}
    {quote&&<section className="vault-quote" aria-label="Transaction review"><h3>Review transaction</h3><dl><div><dt>Asset</dt><dd>{quote.snapshot.symbol} {contractLink(quote.snapshot.asset,short(quote.snapshot.asset))}</dd></div><div><dt>{mode==='deposit'?'Deposit':'Receive'}</dt><dd>{formatUnits(BigInt(quote.assets),quote.snapshot.decimals)} {quote.snapshot.symbol}</dd></div><div><dt>{mode==='deposit'?'Minimum shares received':'Maximum shares spent'}</dt><dd title={formatUnits(BigInt(quote.limitShares),quote.snapshot.shareDecimals)}>{formatUnits(BigInt(quote.limitShares),quote.snapshot.shareDecimals)}</dd></div><div><dt>Recipient</dt><dd>{short(quote.snapshot.account)} (your wallet)</dd></div><div><dt>Approval spender</dt><dd>{contractLink(quote.snapshot.bundle,'Morpho VaultBundlesV1')}</dd></div><div><dt>Quote expires</dt><dd>{new Date(quote.deadline*1000).toLocaleTimeString()}</dd></div></dl><p>Approval is limited to {mode==='deposit'?'this deposit amount':'the maximum share amount shown'}. No unlimited approval is requested.</p><button className="vault-primary" disabled={disabled} onClick={()=>void execute()}>{busy?'Waiting for wallet…':quote.allowance===quote.approvalAmount?`Confirm ${mode==='deposit'?'deposit':'withdrawal'}`:BigInt(quote.allowance)>0n?'Reset allowance to zero':`Approve ${mode==='deposit'?quote.snapshot.symbol:'vault shares'}`}</button></section>}
    {transaction&&<p className="vault-tx-status"><a href={`${explorer}/tx/${transaction.hash}`} target="_blank" rel="noreferrer">Transaction {short(transaction.hash)} ↗</a> · {transaction.status}</p>}{pending&&!busy&&<button className="secondary" disabled={!provider} onClick={()=>void checkConfirmation()}>Check confirmation</button>}{pending&&!provider&&<p className="notice">Reconnect a wallet on {chain} to check confirmation, or follow the transaction link.</p>}
    {message&&<p role="status" className="notice">{message}</p>}{error&&<p role="alert" className="error">{error}</p>}{error===SIGN_IN_FIRST&&account&&<SignInButton address={account}/>}{loading&&<p role="status">Refreshing vault state…</p>}
   </section></div></main></div>;
}
