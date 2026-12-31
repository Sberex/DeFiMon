import {useEffect,useState} from 'react';
import type {WalletChoice} from './VaultWalletControl';
import type {VaultWalletProvider} from './vault-wallet';
import {unnamedWallet} from './wallet-apps';
/** The wallets in this browser: every one that announces itself (EIP-6963), else the single one older wallets put on the page. */
export function useWalletChoices():WalletChoice[]{
 const [choices,setChoices]=useState<WalletChoice[]>([]);
 useEffect(()=>{
  const discover=(e:Event)=>{const v=(e as CustomEvent<WalletChoice>).detail;if(typeof v?.provider?.request==='function'&&typeof v.info?.uuid==='string'&&v.info.uuid.length>0&&v.info.uuid.length<200&&typeof v.info.name==='string'&&v.info.name.trim()&&v.info.name.length<100)setChoices(old=>{const found=old.filter(x=>x.info.uuid!=='injected');return found.some(x=>x.info.uuid===v.info.uuid||x.provider===v.provider)?found:[...found,v];});};
  window.addEventListener('eip6963:announceProvider',discover);window.dispatchEvent(new Event('eip6963:requestProvider'));
  const older=()=>{const injected=(window as any).ethereum as VaultWalletProvider|undefined;if(typeof injected?.request==='function')setChoices(old=>old.length?old:[unnamedWallet(injected)]);};
  older();
  // The browser of a phone app may add its wallet a moment after the page is open. MetaMask's app then sends this event.
  window.addEventListener('ethereum#initialized',older);const later=[500,2000].map(ms=>setTimeout(older,ms));
  return()=>{window.removeEventListener('eip6963:announceProvider',discover);window.removeEventListener('ethereum#initialized',older);later.forEach(clearTimeout);};
 },[]);
 return choices;
}
