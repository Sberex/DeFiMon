import { SITE } from './site';
import type { WalletChoice } from './VaultWalletControl';
import type { VaultWalletProvider } from './vault-wallet';
/**
 * The wallets of the specification (docs/operations/wallet-sign-in.md, "Which wallets work"). This list never decides which wallet may
 * connect: every installed one shows itself (src/wallet-choices.ts). It says where to get a wallet, how a page opens in a wallet's app
 * on a phone, and which name and logo belong to a wallet that does not tell them. Logos: public/wallet-logos/<id>.webp.
 */
export interface WalletApp {
  id: string; name: string; /** The wallet's own name for itself in EIP-6963. */ rdns: string; /** Where it is downloaded. */ get: string;
  /** What the wallet sets on its provider, for one that does not announce itself. */ flags: string[];
  /** The link that opens a web page in the browser of the wallet's app. Only where the wallet's makers publish one that works. */ open?: (page: string) => string;
}
const encoded = encodeURIComponent;
export const walletApps: readonly WalletApp[] = [
  // https://docs.metamask.com/metamask-connect/evm/guides/metamask-exclusive/use-deeplinks/
  { id: 'metamask', name: 'MetaMask', rdns: 'io.metamask', get: 'https://metamask.io/download', flags: ['isMetaMask'], open: page => `https://link.metamask.io/dapp/${page.replace(/^https:\/\//, '')}` },
  // The form that Rabby's own page https://go.rabby.io/mobile/ hands to the app.
  { id: 'rabby', name: 'Rabby Wallet', rdns: 'io.rabby', get: 'https://rabby.io/', flags: ['isRabby'], open: page => `https://go.rabby.io/mobile/?_cmd=open-dapp&dapp=${encoded(page)}` },
  // https://docs.cdp.coinbase.com/coinbase-wallet/developer-guidance/mobile-dapp-integration
  { id: 'coinbase', name: 'Coinbase Wallet', rdns: 'com.coinbase.wallet', get: 'https://www.coinbase.com/wallet/downloads', flags: ['isCoinbaseWallet'], open: page => `https://go.cb-w.com/dapp?cb_url=${encoded(page)}` },
  // https://web3.okx.com/build/docs/waas/app-universal-link
  { id: 'okx', name: 'OKX Wallet', rdns: 'com.okex.wallet', get: 'https://web3.okx.com/download', flags: ['isOkxWallet', 'isOKExWallet'], open: page => `https://web3.okx.com/download?deeplink=${encoded(`okx://wallet/dapp/url?dappUrl=${encoded(page)}`)}` },
  // https://docs.phantom.com/phantom-deeplinks/other-methods/browse
  { id: 'phantom', name: 'Phantom', rdns: 'app.phantom', get: 'https://phantom.com/download', flags: ['isPhantom'], open: page => `https://phantom.com/ul/browse/${encoded(page)}?ref=${encoded(SITE)}` },
  // Its links (link.trustwallet.com) stopped opening pages in December 2026, so there is none here.
  { id: 'trust', name: 'Trust Wallet', rdns: 'com.trustwallet.app', get: 'https://trustwallet.com/download', flags: ['isTrust', 'isTrustWallet'] },
  { id: 'brave', name: 'Brave Wallet', rdns: 'com.brave.wallet', get: 'https://brave.com/download/', flags: ['isBraveWallet'] },
  { id: 'rainbow', name: 'Rainbow', rdns: 'me.rainbow', get: 'https://rainbow.me/download', flags: ['isRainbow'] },
  { id: 'zerion', name: 'Zerion', rdns: 'io.zerion.wallet', get: 'https://zerion.io/download', flags: ['isZerion'] },
  { id: 'binance', name: 'Binance Wallet', rdns: 'com.binance.wallet', get: 'https://www.binance.com/en/web3wallet', flags: ['isBinance'] },
  { id: 'bitget', name: 'Bitget Wallet', rdns: 'com.bitget.web3', get: 'https://web3.bitget.com/en/wallet-download', flags: ['isBitKeep', 'isBitgetWallet'] },
  { id: 'bybit', name: 'Bybit Wallet', rdns: 'com.bybit', get: 'https://www.bybit.com/en/web3', flags: ['isBybit'] },
  { id: 'core', name: 'Core', rdns: 'app.core.extension', get: 'https://core.app/', flags: ['isAvalanche'] },
  { id: 'enkrypt', name: 'Enkrypt', rdns: 'com.enkrypt', get: 'https://www.enkrypt.com/', flags: ['isEnkrypt'] },
  { id: 'frame', name: 'Frame', rdns: 'sh.frame', get: 'https://frame.sh/', flags: ['isFrame'] },
  { id: 'onekey', name: 'OneKey', rdns: 'so.onekey.app.wallet', get: 'https://onekey.so/download/', flags: ['isOneKey'] },
  { id: 'talisman', name: 'Talisman', rdns: 'xyz.talisman', get: 'https://talisman.xyz/download', flags: ['isTalisman'] },
  { id: 'tokenpocket', name: 'TokenPocket', rdns: 'pro.tokenpocket', get: 'https://www.tokenpocket.pro/en/download/app', flags: ['isTokenPocket'] },
];
/** How many stand in the window at once. The others open with "More wallets". */
export const SHOWN_FIRST = 10;
export const walletLogo = (id: string) => `${import.meta.env.BASE_URL}wallet-logos/${id}.webp`;

/** The entry of an installed wallet. MetaMask's app calls itself io.metamask.mobile, for example. */
export function appOf({ info }: WalletChoice): WalletApp | undefined {
  const rdns = info.rdns?.toLowerCase(), name = info.name.trim().toLowerCase();
  return walletApps.find(app => rdns ? rdns === app.rdns || rdns.startsWith(`${app.rdns}.`) : name === app.name.toLowerCase());
}
/** The installed wallets, those of the list first and in its order. The browser gives them in the order in which they happened to load. */
export function listedFirst(choices: readonly WalletChoice[]): WalletChoice[] {
  const place = (c: WalletChoice) => { const app = appOf(c); return app ? walletApps.indexOf(app) : walletApps.length; };
  return [...choices].sort((a, b) => place(a) - place(b));
}
/**
 * The wallet behind a provider that gives no name, as in the browsers of some phone apps. Many wallets call themselves MetaMask as well,
 * so that sites made for MetaMask work, and therefore MetaMask is asked last.
 */
export function unnamedWallet(provider: VaultWalletProvider): WalletChoice {
  const set = provider as unknown as Record<string, unknown>, app = [...walletApps.slice(1), walletApps[0]!].find(a => a.flags.some(flag => set[flag] === true));
  return { provider, info: app ? { uuid: 'injected', name: app.name, rdns: app.rdns } : { uuid: 'injected', name: 'Browser wallet' } };
}
/** A phone has no wallet in its browser: each wallet's app has a browser of its own. An iPad calls itself a Mac. */
export const onPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
