import {useEffect,useRef,useState,type RefObject} from 'react';
import type {Address} from 'viem';
import type {VaultWalletProvider} from './vault-wallet';
import {WalletList} from './WalletList';
import {appOf,walletLogo} from './wallet-apps';
export interface WalletChoice {provider:VaultWalletProvider;info:{uuid:string;name:string;icon?:string;/** The wallet's own name for itself, such as io.metamask. */rdns?:string}}
/** The picture the wallet sends of itself, else the logo we have of it, else its first letter. A page never loads a picture from an address the wallet names. */
export function WalletIcon({choice}:{choice:WalletChoice|null}){
 const sent=choice?.info.icon?.trim()??'',app=choice?appOf(choice):undefined;
 const icons=[/^data:image\/(?:svg\+xml|png|webp|jpeg|gif)[;,]/i.test(sent)&&sent.length<=65536?sent:'',app?walletLogo(app.id):''].filter(Boolean);
 const [failed,setFailed]=useState<string[]>([]),icon=icons.find(i=>!failed.includes(i));
 return <span className="vault-wallet-icon" aria-hidden="true">{icon?<img key={icon} src={icon} alt="" onError={()=>setFailed(old=>[...old,icon])}/>:choice?.info.name.slice(0,1)??'◈'}</span>;
}
export function VaultWalletControl({choices,account,wallet,chain,explorer,disabled,pending,onConnect,onCancel,onDisconnect,page,opener}:{choices:WalletChoice[];account:Address|null;wallet:WalletChoice|null;chain:string;explorer:string;disabled:boolean;pending:boolean;onConnect:(choice:WalletChoice)=>Promise<boolean>;onCancel:()=>void;onDisconnect:()=>void;/** This page, to open in a wallet's app. */page:string;/** Opens the window from another button on the page. */opener:RefObject<(()=>void)|null>}){
 const dialog=useRef<HTMLDialogElement>(null),attempt=useRef(0);
 const [view,setView]=useState<'wallets'|'account'|null>(null),[selected,setSelected]=useState<WalletChoice|null>(null),[waiting,setWaiting]=useState(false),[error,setError]=useState(''),[copied,setCopied]=useState(false);
 const short=account?`${account.slice(0,6)}…${account.slice(-4)}`:'';
 function close(){attempt.current++;onCancel();setView(null);setSelected(null);setWaiting(false);setError('');setCopied(false);}
 useEffect(()=>{if(view){if(!dialog.current?.open)dialog.current?.showModal();}else dialog.current?.close();},[view]);
 useEffect(()=>{if(!view)return;const previous=document.documentElement.style.overflow;document.documentElement.style.overflow='hidden';return()=>{document.documentElement.style.overflow=previous;};},[view]);
 useEffect(()=>()=>{attempt.current++;},[]);
 useEffect(()=>{opener.current=()=>{setError('');setView('wallets');};return()=>{opener.current=null;};},[opener]);
 // A provider disconnect or account removal also dismisses its account menu.
 useEffect(()=>{if(!account&&view==='account')close();},[account,view]);
 async function select(choice:WalletChoice){
  const token=++attempt.current;setSelected(choice);setWaiting(true);setError('');
  try{const connected=await onConnect(choice);if(token===attempt.current&&connected)close();}
  catch(e){if(token===attempt.current)setError(e instanceof Error?e.message:'Wallet connection could not complete. Try again.');}
  finally{if(token===attempt.current)setWaiting(false);}
 }
 return <div className="vault-wallet-connect">
  <button className={account?'vault-account-button':'vault-connect-button'} disabled={disabled} onClick={()=>{setError('');setView(account?'account':'wallets');}} aria-haspopup="dialog" aria-expanded={view!==null} aria-label={account?`Wallet account ${short}`:'Connect wallet'}>{account?<><WalletIcon choice={wallet}/><span>{short}</span><span aria-hidden="true">⌄</span></>:<>Connect wallet<span aria-hidden="true">↗</span></>}</button>
  <dialog ref={dialog} className="vault-wallet-dialog" aria-labelledby="vault-wallet-dialog-title" onCancel={e=>{e.preventDefault();close();}} onClick={e=>{if(e.target===e.currentTarget){const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close();}}}>
   <div className="vault-wallet-dialog-heading">{selected?<button className="vault-dialog-icon" aria-label="Back to wallets" onClick={()=>{attempt.current++;onCancel();setSelected(null);setWaiting(false);setError('');}}>←</button>:<span className="vault-wallet-dialog-mark" aria-hidden="true">◈</span>}<h2 id="vault-wallet-dialog-title">{view==='account'?'Your wallet':selected?selected.info.name:'Connect wallet'}</h2><button className="vault-dialog-icon" aria-label="Close wallet dialog" onClick={close}>×</button></div>
   {view==='account'&&account?<>
    <div className="vault-account-details"><WalletIcon choice={wallet}/><strong>{short}</strong><span>{wallet?.info.name??'Browser wallet'} · {chain}</span><code>{account}</code></div>
    <div className="vault-account-actions"><button className="secondary" onClick={()=>{void navigator.clipboard.writeText(account).then(()=>setCopied(true)).catch(()=>setError('Copy unavailable. Select the address above to copy it.'));}}>{copied?'Copied':'Copy address'}</button><a className="secondary" href={`${explorer}/address/${account}`} target="_blank" rel="noreferrer">View on explorer ↗</a></div>
    <button className="vault-wallet-menu-row" disabled={pending} onClick={()=>{setView('wallets');setSelected(null);setError('');}}>Switch wallet <span aria-hidden="true">↗</span></button>
    <button className="vault-wallet-menu-row vault-disconnect" onClick={()=>{onDisconnect();close();}}>Disconnect wallet <span aria-hidden="true">⏻</span></button>
    {pending&&<p className="vault-wallet-help">Your pending transaction continues on-chain after disconnecting. Its explorer link stays on this page.</p>}
   </>:selected?<div className="vault-wallet-connecting"><div className={waiting?'vault-wallet-connecting-icon waiting':'vault-wallet-connecting-icon'}><WalletIcon choice={selected}/></div><h3>{waiting?`Continue in ${selected.info.name}`:'Connection not completed'}</h3><p>{waiting?'Accept the connection request in your wallet. Confirm the vault network if prompted.':'You can retry or choose a different wallet.'}</p>{error&&<p role="alert" className="vault-wallet-error">{error}</p>}{waiting?<p role="status" className="vault-wallet-waiting">Waiting for wallet confirmation…</p>:<button className="secondary" onClick={()=>void select(selected)}>Try again</button>}</div>:<>
    {choices.length>0&&<p className="vault-wallet-intro">Choose a wallet to continue on {chain}.</p>}<WalletList choices={choices} verb="Connect" onChoose={choice=>void select(choice)} page={page}/>
    <p className="vault-wallet-help">Connecting shares your public address. Deposits and withdrawals require a separate review and wallet confirmation.</p>
   </>}{view==='account'&&error&&<p className="vault-wallet-error" role="alert">{error}</p>}
  </dialog>
 </div>;
}
