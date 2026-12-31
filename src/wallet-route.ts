import type { NetworkId } from './types';
import { networkOrder } from './networks';
import type { Section } from './components/institutional/AppShell';

/**
 * The loaded wallet, open section and extra token contracts live in the page address
 * (`?wallet=0x…&section=alerts&tokens=base:0x…`). A link may also hold a wallet name
 * (`?wallet=vitalik.eth`), which is replaced by its address once it is looked up. A reload, a restored browser tab or a
 * shared link then reopens the same view and re-checks the wallet. Nothing is written to
 * browser storage: the address bar is the only place the wallet is kept.
 */
export type WalletRoute = { wallet: string | null; section: Section; tokens: { network: NetworkId; address: string }[] };

export const routeSections: readonly Section[] = ['simple', 'overview', 'history', 'alerts', 'net-position', 'recommendations', 'cookbook', 'discovery', 'savings', 'pegged', 'prediction-markets', 'risk'];
/** Sections that show the wallet that was checked. The others are about markets and coins. */
export const aboutWallet = (section: Section) => !['cookbook', 'discovery', 'savings', 'pegged', 'prediction-markets'].includes(section);
/** The page a visitor sees first. Its name stays out of the page address. The owner chose this view on 22 December 2026. */
export const firstSection: Section = 'simple';
const walletPattern = /^0x[0-9a-fA-F]{40}$/;
const tokenPattern = /^0x[0-9a-f]{40}$/;
const zero = /^0x0{40}$/i;

export function isWalletAddress(value: string) { return walletPattern.test(value) && !zero.test(value); }

/** Looks like an ENS name (vitalik.eth, name.base.eth). The server checks the exact spelling rules and looks it up. */
export function isWalletName(value: string) { return value.length <= 255 && /^[^\s./\\:?#%@&]+(?:\.[^\s./\\:?#%@&]+)+$/.test(value); }

export function readWalletRoute(search: string): WalletRoute {
  const query = new URLSearchParams(search);
  const wallet = query.get('wallet')?.trim() ?? '';
  const section = query.get('section') ?? '';
  if (section === 'prediction-markets') {
    return { wallet: null, tokens: [], section: import.meta.env.VITE_PREDICTION_MARKETS_ENABLED === 'false' ? firstSection : section };
  }
  const tokens: WalletRoute['tokens'] = [];
  for (const entry of (query.get('tokens') ?? '').split(',')) {
    const [network, raw] = entry.split(':');
    const address = raw?.trim().toLowerCase() ?? '';
    if (!networkOrder.includes(network as NetworkId) || !tokenPattern.test(address) || zero.test(address)) continue;
    if (tokens.length >= 20 || tokens.some(t => t.network === network && t.address === address)) continue;
    tokens.push({ network: network as NetworkId, address });
  }
  return { wallet: isWalletAddress(wallet) || isWalletName(wallet) ? wallet : null, section: (routeSections as readonly string[]).includes(section) ? section as Section : firstSection, tokens };
}

/** Rewrites only DeFiMon's own keys and keeps any other query values and the hash. */
export function walletRouteSearch(currentSearch: string, route: WalletRoute) {
  const query = new URLSearchParams(currentSearch);
  query.delete('wallet'); query.delete('section'); query.delete('tokens');
  const publicPage = route.section === 'prediction-markets';
  if (new URLSearchParams(currentSearch).get('section') === 'prediction-markets' && !publicPage) {
    query.delete('asset'); query.delete('date');
  }
  if (route.wallet && !publicPage) query.set('wallet', route.wallet);
  if (route.section !== firstSection) query.set('section', route.section);
  if (!publicPage && route.wallet && route.tokens.length) query.set('tokens', route.tokens.map(t => `${t.network}:${t.address}`).join(','));
  const text = query.toString().replace(/%3A/gi, ':').replace(/%2C/gi, ',');
  return text ? `?${text}` : '';
}

/** A lazily loaded section file that no longer exists, usually because a newer version was deployed. */
export function isStaleChunkError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Failed to fetch/i.test(message);
}
