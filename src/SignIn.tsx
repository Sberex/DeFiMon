import { useEffect, useId, useRef, useState } from 'react';
import parameters from '../config/config.json' with { type: 'json' };
import { choose, signIn, signOut, signOutEverywhere, useOwner, type VisibleTo } from './sign-in';
import { SITE } from './site';
import { WalletIcon, type WalletChoice } from './VaultWalletControl';
import { useWalletChoices } from './wallet-choices';
import { isWalletAddress } from './wallet-route';
import './styles/sign-in.css';
/** Signing in with a wallet, as people see it (docs/operations/wallet-sign-in.md). It opens the private parts of that one wallet. */
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`, HOST = new URL(SITE).host;
const called = (wallet: string) => isWalletAddress(wallet) ? short(wallet) : `the wallet behind ${wallet}`;
/** A phone has no wallet in its browser: the wallet app has a browser of its own. The link carries no wallet address. */
const onPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

/** `address` may be the name of a private wallet: the server does not say which address it stands for, so any account may try. */
export function SignInButton({ address, label = 'Sign in with wallet' }: { address: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className="sign-in-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>{label}</button>{open && <SignInDialog address={address} onClose={() => setOpen(false)} />}</>;
}
function SignInDialog({ address, onClose }: { address: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), attempt = useRef(0), title = useId(), choices = useWalletChoices();
  const [chosen, setChosen] = useState<WalletChoice | null>(null), [waiting, setWaiting] = useState(false), [problem, setProblem] = useState('');
  useEffect(() => { const box = dialog.current, before = document.documentElement.style.overflow; box?.showModal(); document.documentElement.style.overflow = 'hidden'; return () => { attempt.current++; document.documentElement.style.overflow = before; box?.close(); }; }, []);
  async function start(choice: WalletChoice) {
    const mine = ++attempt.current, wanted = () => mine === attempt.current; setChosen(choice); setWaiting(true); setProblem('');
    try { await signIn(choice.provider, choice.info.name, isWalletAddress(address) ? address : null, wanted); if (wanted()) onClose(); }
    catch (e) { if (wanted()) { setProblem(e instanceof Error ? e.message : 'You are not signed in. Nothing was changed.'); setWaiting(false); } }
  }
  const back = () => { attempt.current++; setChosen(null); setWaiting(false); setProblem(''); };
  return <dialog ref={dialog} className="vault-wallet-dialog" aria-labelledby={title} onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target !== e.currentTarget) return; const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose(); }}>
    <div className="vault-wallet-dialog-heading">{chosen ? <button type="button" className="vault-dialog-icon" aria-label="Back to wallets" onClick={back}>←</button> : <span />}<h2 id={title}>{chosen ? chosen.info.name : 'Sign in with wallet'}</h2><button type="button" className="vault-dialog-icon" aria-label="Close" onClick={onClose}>×</button></div>
    {chosen ? <div className="vault-wallet-connecting"><div className={waiting ? 'vault-wallet-connecting-icon waiting' : 'vault-wallet-connecting-icon'}><WalletIcon choice={chosen} /></div>
      {waiting ? <><h3 role="status">Continue in {chosen.info.name}</h3><p>Signing is free and moves no coins. The text names {HOST}: sign only when it does.</p></> : <><p className="vault-wallet-error" role="alert">{problem}</p><button type="button" className="secondary" onClick={() => { void start(chosen); }}>Try again</button></>}</div>
      : <><p className="vault-wallet-intro">Sign a short text with {called(address)} to show that it is yours. It is free and moves no coins.</p>
        {choices.length ? <div className="vault-wallet-options">{choices.map(c => <button key={c.info.uuid} type="button" className="vault-wallet-option" aria-label={`Sign in with ${c.info.name}`} onClick={() => { void start(c); }}><WalletIcon choice={c} /><span>{c.info.name}</span><small>Installed</small><span aria-hidden="true">›</span></button>)}</div>
          : onPhone() ? <div className="vault-wallet-empty"><h3>Open this page in your wallet</h3><p>Wallet apps have a browser of their own. Open {HOST} there, then sign in again.</p><a className="secondary" href={`https://link.metamask.io/dapp/${HOST}`} rel="noreferrer">Open in MetaMask</a></div>
            : <div className="vault-wallet-empty"><h3>No wallet found in this browser</h3><p>Install a wallet such as MetaMask or Rabby, then load this page again.</p><div className="sign-in-links"><a className="secondary" href="https://metamask.io/download/" target="_blank" rel="noreferrer">Get MetaMask ↗</a><a className="secondary" href="https://rabby.io/" target="_blank" rel="noreferrer">Get Rabby ↗</a></div></div>}
        <p className="vault-wallet-help">The sign-in lasts {parameters.signIn.sessionDays} days in this browser. DeFiMon never asks for a transaction, a coin approval or a recovery phrase to sign you in. Safe and other contract wallets can’t sign in yet.</p></>}
  </dialog>;
}

/** At the top of the page, beside the wallet on the screen. */
export function SignedIn({ address }: { address: string }) {
  const { signedIn } = useOwner(address), [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  if (!signedIn) return null;
  async function everywhere() { setBusy(true); setProblem(''); try { await signOutEverywhere(address); } catch (e) { setProblem(e instanceof Error ? e.message : 'Not done. Try again.'); } finally { setBusy(false); setSure(false); } }
  return <span className="signed-in"><strong>Signed in with {short(address)}</strong>
    {sure ? <><span>End every sign-in of this wallet, on all devices?</span><button type="button" className="text-button" disabled={busy} onClick={() => { void everywhere(); }}>Yes, sign out everywhere</button><button type="button" className="text-button" disabled={busy} onClick={() => setSure(false)}>No</button></>
      : <><button type="button" className="text-button" onClick={() => { void signOut(address); }}>Sign out</button><button type="button" className="text-button" onClick={() => setSure(true)}>Sign out everywhere</button></>}
    {problem && <span role="alert">{problem}</span>}</span>;
}

/** On History and Alerts: the way in for the owner, and the choice who can see the two pages. */
export function OwnerBar({ address, page }: { address: string; page: 'History' | 'Alerts' }) {
  const { ready, signedIn, visibleTo, secret } = useOwner(address), [saving, setSaving] = useState<VisibleTo | null>(null), [problem, setProblem] = useState(''), name = useId();
  if (!ready) return null;
  if (!signedIn) return <section className="owner-bar" aria-label="Sign in"><p>{page === 'History' ? 'Sign in as the owner to see and change your saved answers, and to choose who can see this page.' : 'Sign in as the owner to choose who can see this page.'}</p><SignInButton address={address} /></section>;
  if (visibleTo === undefined) return null;
  if (secret) return <section className="owner-bar" aria-label="Who can see this wallet"><p><strong>Only you can see this wallet.</strong> DeFiMon shows nothing about it to anyone else, on any page or in Claude and ChatGPT. Your Telegram alerts go on.</p></section>;
  const now = saving ?? visibleTo ?? 'everyone';
  async function pick(to: VisibleTo) { if (saving) return; setSaving(to); setProblem(''); try { await choose(address, to); } catch (e) { setProblem(e instanceof Error ? e.message : 'The choice was not saved. Try again.'); } finally { setSaving(null); } }
  return <section className="owner-bar" aria-label="Who can see this wallet"><fieldset><legend>Who can see this wallet’s History and Alerts?</legend>
    {([['everyone', 'Everyone', 'Anyone who enters the address'], ['owner', 'Only me', 'You, after signing in with this wallet']] as const).map(([id, label, note]) => <label key={id} className={now === id ? 'chosen' : undefined}><input type="radio" name={name} checked={now === id} onChange={() => { void pick(id); }} /><span>{label}<small>{note}</small></span></label>)}</fieldset>
    <p role="status">{saving ? 'Saving…' : visibleTo === 'owner' ? 'Closed to everyone else within a few minutes, also in Claude and ChatGPT. Your Telegram alerts go on.' : 'The other pages stay open to everyone: they show only what is public on the chain.'}</p>
    {problem && <p role="alert" className="error">{problem}</p>}</section>;
}
/** Instead of a page that its owner closed. `unknown`: the owner's choice could not be read, so the page stays closed for now. */
export function PrivatePage({ address, page, unknown = false }: { address: string; page: 'History' | 'Alerts'; unknown?: boolean }) {
  const { others } = useOwner(address);
  if (unknown) return <section className="owner-bar closed-page" aria-label={page}><h2>This page can’t be shown right now</h2><p>DeFiMon could not check who may see it. Try again in a few minutes.</p></section>;
  return <section className="owner-bar closed-page" aria-label={page}><h2>The owner of this wallet keeps this page private</h2>
    <p>{others.length ? `You are signed in with ${others.map(short).join(', ')}. This page is about ${short(address)}. Sign in with that wallet to see it.` : 'If it is your wallet, sign in to see it.'}</p><SignInButton address={address} /></section>;
}
/** Instead of everything about a wallet that DeFiMon shows to its owner only. It asks for a sign-in and does not say that the wallet is private. `address` is what was searched for, so it may be a name. `onSignedIn` reads the wallet again. */
export function PrivateWallet({ address, onSignedIn }: { address: string; onSignedIn: () => void }) {
  const { signedIn, others } = useOwner(address), done = useRef(onSignedIn), named = !isWalletAddress(address), wallets = others.join(), tried = useRef(wallets); done.current = onSignedIn;
  // Which wallet a private name stands for is known to the server only: ask again after each new sign-in.
  useEffect(() => { if (signedIn || (named && wallets.length > tried.current.length)) done.current(); tried.current = wallets; }, [signedIn, named, wallets]);
  return <section className="owner-bar closed-page" aria-label="Sign in"><p className="sign-in-first">{named && others.length ? `You are signed in with ${others.map(short).join(', ')}, which is another wallet. ` : ''}Sign in with {called(address)} to see this page.</p><SignInButton address={address} /></section>;
}
