import { useState } from 'react';
import { appOf, listedFirst, onPhone, SHOWN_FIRST, walletApps, walletLogo, type WalletApp } from './wallet-apps';
import { WalletIcon, type WalletChoice } from './VaultWalletControl';
import './styles/wallet-list.css';

const Logo = ({ app }: { app: WalletApp }) => <span className="wallet-app-logo" aria-hidden="true"><img src={walletLogo(app.id)} alt="" width={36} height={36} loading="lazy" decoding="async" /></span>;
/** A computer needs a wallet first. The page finds it once it is loaded again. */
const GetWallet = ({ app }: { app: WalletApp }) => <a className="wallet-app" href={app.get} target="_blank" rel="noreferrer" aria-label={`Get ${app.name}`}><Logo app={app} /><span>{app.name}</span><small aria-hidden="true">Get ↗</small></a>;

/**
 * The wallets to choose from, on the vault page and for signing in: first those in this browser, then the others of the specification with
 * the way to each. `verb`: what pressing a wallet does. `page`: the page that opens in a wallet's app. The link passes through the
 * wallet maker's website, so it must not hold a wallet address. `copy`: the page to copy, which stays on the device.
 */
export function WalletList({ choices, verb, onChoose, page, copy = page }: { choices: WalletChoice[]; verb: string; onChoose: (choice: WalletChoice) => void; page: string; copy?: string }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null), found = new Set(choices.map(c => appOf(c)?.id)), others = walletApps.filter(app => !found.has(app.id));
  const installed = choices.length > 0 && <div className="vault-wallet-options">{listedFirst(choices).map(c => <button key={c.info.uuid} type="button" className="vault-wallet-option" aria-label={`${verb} ${c.info.name}`} onClick={() => onChoose(c)}><WalletIcon choice={c} /><span>{c.info.name}</span><small>Installed</small><span aria-hidden="true">›</span></button>)}</div>;
  if (onPhone()) {
    if (installed) return installed; // The page is open in a wallet's app already.
    return <div className="wallet-apps"><h3>Open this page in your wallet app</h3><p>A wallet app has a browser of its own. This page finds the wallet there.</p>
      <div className="wallet-app-list">{others.filter(app => app.open).map(app => <a key={app.id} className="wallet-app" href={app.open!(page)} rel="noreferrer" aria-label={`Open in ${app.name}`}><Logo app={app} /><span>{app.name}</span><small aria-hidden="true">Open ›</small></a>)}</div>
      <h3>Another wallet app</h3><p>For Trust Wallet, Rainbow, Zerion and others: copy the link and open it in the app’s own browser. In the Brave browser, open it as usual.</p>
      <button type="button" className="secondary" onClick={() => { void Promise.resolve().then(() => navigator.clipboard.writeText(copy)).then(() => setCopied('yes'), () => setCopied('no')); }}>{copied === 'yes' ? 'Link copied' : 'Copy the link'}</button>
      {copied === 'no' && <p role="alert">Copying did not work. Hold the link to copy it: <code>{copy}</code></p>}</div>;
  }
  const get = <><p>{installed ? 'Install another one' : 'Install one of these'}, then load this page again. Ledger and Trezor work through MetaMask or Rabby.</p>
    <div className="wallet-app-list">{others.slice(0, SHOWN_FIRST).map(app => <GetWallet key={app.id} app={app} />)}</div></>, rest = others.slice(SHOWN_FIRST);
  const more = rest.length > 0 && <details><summary>More wallets ({rest.length})</summary><div className="wallet-app-list">{rest.map(app => <GetWallet key={app.id} app={app} />)}</div></details>;
  if (!installed) return <div className="wallet-apps"><h3>No wallet found in this browser</h3>{get}{more}</div>;
  return <>{installed}<details className="wallet-apps"><summary>Use another wallet</summary>{get}{more}</details></>;
}
