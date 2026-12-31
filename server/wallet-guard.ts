import parameters from '../config/config.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { LOSSES, peggedTo } from '../src/losses.js';
import { isNetworkId, networkNames } from '../src/networks.js';
import { allPools } from '../src/uniswap.js';
import type { ChainName, NetworkId, PendleContractReference, Portfolio } from '../src/types.js';
import type { WalletHistoryFile } from '../src/wallet-history.js';
import { networks } from './networks.js';
import type { PositionObservation, PositionWatch } from './position-alert-tracker.js';
import { evmChains } from './token-registry.js';
import { llamaCoin } from './tx-history/prices.js';
/**
 * "Watch all loans and coins of this wallet" (docs/alerts/telegram-alerts.md, alerts 1, 4 and 5). A full reading every few hours finds
 * where the wallet has loans and which coins it holds. The five-minute check then reads only those places, so a new loan is watched
 * without a rule of its own, asks the prices of those coins, and says when the loans can't be read.
 */
export const WALLET_GUARD_PATH = 'analysis/wallet-guard.json';
const settings = parameters.alerts, MINUTE = 60_000, HOUR = 3_600_000, KEPT = 200, MOST_PLACES = 6, MOST_WHERE = 4;
const BLIND = settings.blindMinutes * MINUTE, SCAN = settings.newLoanHours * HOUR, COIN_WAIT = settings.coinFallMinutes * MINUTE;
/** A lender that could not be searched for new loans in four full readings. */
const SCAN_LATE = 4 * SCAN;
export type Follows = 'USD' | 'BTC' | 'ETH';
export interface GuardCoin {
  /** The name DefiLlama knows it by. */ source: string; symbol: string; follows: Follows; usd: number; where: { name: string; usd: number }[];
  /** The middle price of the days before, in what the coin follows. */ usual?: { price: number; at: string };
  /** Since when every reading was under the usual price by `coinFallPercent` or more. */ lowSince?: string; /** Since when it is back. */ backSince?: string;
  /** The fall that the last message told, in percent. */ told?: number;
}
export interface GuardWallet {
  address: string; /** When the switch was turned on. */ since: string; /** The last full reading, and whether every lender answered. */ scan?: { at: string; complete: boolean };
  /** Every lender on every network, `network:protocol`, with the time it was last searched. */ searched: Record<string, string>;
  /** Where the wallet has a loan or a deposit. */ places: string[]; coins: GuardCoin[];
  /** Every loan, by its key in the position tracker, with the last time it could be read. */ loans: Record<string, { label: string; okAt: string; healthFactor: number | null }>;
  /** Told that loans can't be read, and since when. */ blind?: { since: string; toldAt: string }; /** Told that lenders could not be searched. */ unsearchedTold?: string;
}
export interface GuardAlert { id: string; type: 'guard'; address: string; timestamp: string; text: string }
export interface WalletGuardFile { version: 1; wallets: GuardWallet[]; notifications: GuardAlert[] }
export const emptyWalletGuard = (): WalletGuardFile => ({ version: 1, wallets: [], notifications: [] });

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v), object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const wallet = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-f]{40}$/.test(v), maybe = (v: unknown, ok: (x: unknown) => boolean) => v === undefined || ok(v);
export function parseWalletGuard(value: unknown): WalletGuardFile {
  const f = value as WalletGuardFile, ids = new Set<string>(), seen = new Set<string>();
  const coin = (c: GuardCoin) => object(c) && typeof c.source === 'string' && typeof c.symbol === 'string' && ['USD', 'BTC', 'ETH'].includes(c.follows) && finite(c.usd) && Array.isArray(c.where) && c.where.every(w => object(w) && typeof w.name === 'string' && finite(w.usd))
    && maybe(c.usual, u => object(u) && finite(u.price) && u.price > 0 && iso(u.at)) && maybe(c.lowSince, iso) && maybe(c.backSince, iso) && maybe(c.told, finite);
  const valid = (w: GuardWallet) => object(w) && wallet(w.address) && !seen.has(w.address) && !!seen.add(w.address) && iso(w.since) && maybe(w.scan, s => object(s) && iso(s.at) && typeof s.complete === 'boolean') && object(w.searched) && Object.values(w.searched).every(iso)
    && Array.isArray(w.places) && w.places.every(p => placeOf(p) !== null) && Array.isArray(w.coins) && w.coins.every(coin) && object(w.loans) && Object.values(w.loans).every(l => object(l) && typeof l.label === 'string' && iso(l.okAt) && (l.healthFactor === null || finite(l.healthFactor)))
    && maybe(w.blind, b => object(b) && iso(b.since) && iso(b.toldAt)) && maybe(w.unsearchedTold, iso);
  if (!f || f.version !== 1 || !Array.isArray(f.wallets) || !Array.isArray(f.notifications) || !f.wallets.every(valid)
    || f.notifications.some(n => !n || !/^[\da-f]{64}$/.test(n.id) || ids.has(n.id) || !ids.add(n.id) || n.type !== 'guard' || !wallet(n.address) || !iso(n.timestamp) || typeof n.text !== 'string')) throw new Error('Invalid wallet guard file; existing records retained.');
  return structuredClone(f);
}
/** `network:protocol`, or null for a place that DeFiMon does not know any more. */
function placeOf(place: unknown): { network: NetworkId; protocol: string } | null {
  if (typeof place !== 'string') return null;
  const [network, protocol, ...more] = place.split(':');
  return isNetworkId(network) && protocol && !more.length && /^[a-z0-9][a-z0-9-]{0,39}$/.test(protocol) ? { network, protocol } : null;
}
/** Anybody can turn the switch on for any wallet, and each one costs a reading every five minutes, so only the first few are watched. */
export function guardedWallets(history: WalletHistoryFile): { address: string; since: string }[] {
  return history.wallets.filter(w => w.loanAlerts?.enabled).map(w => ({ address: w.address.toLowerCase(), since: w.loanAlerts!.updatedAt })).sort((a, b) => a.since.localeCompare(b.since)).slice(0, settings.mostWatchedWallets);
}
const of = (file: WalletGuardFile, on: { address: string; since: string }): GuardWallet => {
  const old = file.wallets.find(w => w.address === on.address);
  return old?.since === on.since ? old : { address: on.address, since: on.since, searched: {}, places: [], coins: [], loans: {} };
};
/** The places to read now, by network. Only lenders that the network still has. */
export function guardPlaces(file: WalletGuardFile, on: { address: string; since: string }): Map<NetworkId, string[]> {
  const out = new Map<NetworkId, string[]>();
  for (const p of of(file, on).places.map(placeOf)) if (p && networks[p.network].protocolIds.includes(p.protocol as never)) out.set(p.network, [...(out.get(p.network) ?? []), p.protocol]);
  return out;
}
/** A full reading is due, sooner when some lender did not answer the last one. */
export function scanDue(file: WalletGuardFile, on: { address: string; since: string }, now: number): boolean {
  const { scan } = of(file, on);
  return !scan || now - Date.parse(scan.at) >= (scan.complete ? SCAN : Math.min(SCAN, HOUR));
}

const idByName = new Map(Object.entries(networkNames).map(([id, name]) => [name, id as NetworkId])), idByChain = new Map(Object.entries(evmChains).map(([network, chain]) => [chain.chainId, network as NetworkId]));
/** The coin whose price counts: the one inside a Pendle token. Null for coins that follow neither the dollar, BTC nor ETH, and for ETH and BTC themselves. */
function watchedCoin(chain: ChainName, address: string, symbol: string, inside?: PendleContractReference): Pick<GuardCoin, 'source' | 'symbol' | 'follows'> | null {
  const base = inside?.underlyingAsset, network = base ? idByChain.get(base.chainId) : idByName.get(chain); if (!network || inside && !base) return null;
  const token = (base?.address ?? address).toLowerCase(), follows = peggedTo(networkNames[network], token);
  if (!/^0x[0-9a-f]{40}$/.test(token) || /^0xe{40}$/.test(token) || token === networks[network].wrappedNative.toLowerCase() || follows !== 'USD' && follows !== 'BTC' && follows !== 'ETH') return null;
  return { source: llamaCoin(network, token), symbol: base?.symbol ?? symbol, follows };
}
/** Every watched coin that the wallet holds or has behind a loan, and where. */
export function coinsOf(portfolio: Portfolio): GuardCoin[] {
  const coins = new Map<string, GuardCoin>(), first = idByName.get(portfolio.chain as ChainName) ? portfolio.chain as ChainName : 'Ethereum';
  const add = (chain: ChainName, address: string, symbol: string, usd: number | null | undefined, name: string, inside?: PendleContractReference) => {
    if (!finite(usd) || !(usd > 0)) return;
    const coin = watchedCoin(chain, address, symbol, inside); if (!coin) return;
    const old = coins.get(coin.source) ?? { ...coin, usd: 0, where: [] }, place = old.where.find(w => w.name === name);
    old.usd += usd; if (place) place.usd += usd; else old.where.push({ name, usd });
    coins.set(coin.source, old);
  };
  for (const p of portfolio.protocols) for (const position of p.positions) for (const a of position.assets) add(p.chain ?? first, a.address, a.symbol, finite(a.priceUsd) ? a.supplied * a.priceUsd : null, `${p.name} on ${p.chain ?? first}`, a.pendleReference);
  for (const w of portfolio.wallets ?? []) for (const t of w.tokens) if (!t.excludedReason) add(w.chain, t.address, t.symbol, t.valueUsd, `your wallet on ${w.chain}`, t.pendleReference);
  for (const r of allPools(portfolio)) for (const p of r.positions) for (const t of p.tokens) add(r.chain, t.address, t.symbol, t.valueUsd, `a pool on ${r.chain}`);
  return [...coins.values()].filter(c => c.usd >= LOSSES.minimumUsd).map(c => ({ ...c, where: c.where.sort((a, b) => b.usd - a.usd) })).sort((a, b) => b.usd - a.usd);
}
/** What a full reading of the wallet found. A lender that did not answer keeps what was known about it. */
export function applyScan(file: WalletGuardFile, on: { address: string; since: string }, portfolio: Portfolio, at: string): WalletGuardFile {
  const old = of(file, on), searched = { ...old.searched }, places = new Set<string>(), failed: string[] = [];
  for (const p of portfolio.protocols) {
    const network = p.chain ? idByName.get(p.chain) : undefined, key = `${network}:${p.id}`; if (!network || p.status === 'not-integrated') continue;
    const read = p.status === 'ok' || p.status === 'partial' && p.balanceDiscoveryComplete === true;
    if (read) searched[key] = at; else { failed.push(key); searched[key] ??= on.since; }
    if (p.positions.some(x => x.assets.some(a => a.supplied > 0 || a.borrowed > 0)) || !read && old.places.includes(key)) places.add(key);
  }
  // A network that was not read at all has no rows here.
  const answered = new Set(portfolio.protocols.map(p => p.chain && idByName.get(p.chain)));
  for (const place of old.places) if (!answered.has(placeOf(place)?.network)) places.add(place);
  const known = new Map(old.coins.map(c => [c.source, c])), found = coinsOf(portfolio), complete = !failed.length && !(portfolio.networks ?? []).some(n => n.status === 'error');
  // While something could not be read, a coin that is missing may only be hidden.
  const coins = [...found.map(c => ({ ...known.get(c.source), ...c })), ...(complete ? [] : old.coins.filter(c => !found.some(f => f.source === c.source)))];
  return keep(file, { ...old, scan: { at, complete }, searched, places: [...places].sort(), coins });
}
/** A full reading that failed is tried again in an hour, not at every check. */
export const failedScan = (file: WalletGuardFile, on: { address: string; since: string }, at: string): WalletGuardFile => keep(file, { ...of(file, on), scan: { at, complete: false } });
const keep = (file: WalletGuardFile, next: GuardWallet): WalletGuardFile => ({ ...file, wallets: [...file.wallets.filter(w => w.address !== next.address), next].sort((a, b) => a.address.localeCompare(b.address)) });

/** Loans that this reading found without a rule of their own. The remains of a loan, under `losses.minimumUsd`, are left out. */
export function loansFound(portfolio: Portfolio, network: NetworkId, on: { address: string; since: string }, known: ReadonlySet<string>, keyOf: (w: PositionWatch) => string): PositionWatch[] {
  return portfolio.protocols.filter(p => !p.chain || p.chain === networkNames[network]).flatMap(p => p.positions.filter(x => x.assets.some(a => a.borrowed > 0) && !(finite(x.debtUsd) && x.debtUsd < LOSSES.minimumUsd)).map((x): PositionWatch => ({ address: on.address, network, protocol: p.id, positionId: x.id, ruleUpdatedAt: on.since, borrowAprAboveSupplyApr: false, healthFactorBelow: true, positionAprBelowPercent: null, auto: true })))
    .filter(w => !known.has(keyOf(w)));
}

export interface CoinPrice { price: number; /** When DefiLlama read it. */ at: string }
/** Prices by the name of the coin: now, and the middle one of the last days. Each in dollars or, for coins that follow BTC or ETH, in that coin. */
export interface CoinPrices { now: ReadonlyMap<string, CoinPrice>; usual: ReadonlyMap<string, number> }
const kyiv = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Europe/Kiev', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const dollars = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`, percent = (v: number) => `${v.toFixed(1)}%`;
const amount = (c: GuardCoin, price: number) => c.follows === 'USD' ? `$${price.toFixed(4)}` : `${price.toFixed(4)} ${c.follows}`;
/** Whose usual price is missing or as old as the last full reading. */
export const usualDue = (c: Pick<GuardCoin, 'usual'>, now: number) => !c.usual || now - Date.parse(c.usual.at) >= SCAN;
/** One reading of one coin: its new state, and the fall in percent when a message is due. */
export function advanceCoin(coin: GuardCoin, prices: CoinPrices, at: string): { coin: GuardCoin; told?: number; price?: number } {
  const fresh = prices.usual.get(coin.source), next = { ...coin, ...(fresh === undefined ? {} : { usual: { price: fresh, at } }) }, now = prices.now.get(coin.source);
  // Without a price nothing is known: the hour goes on, and nothing is said or cleared.
  if (!now || !next.usual) return { coin: next };
  // While the coin is down, its usual price is the one from before the fall. Else a coin that stays down would soon be "usual".
  if ((coin.lowSince || coin.told !== undefined) && coin.usual) next.usual = coin.usual;
  const fall = (1 - now.price / next.usual.price) * 100, since = (from: string | undefined) => from !== undefined && Date.parse(at) - Date.parse(from) >= COIN_WAIT;
  if (fall >= settings.coinFallPercent) {
    delete next.backSince; next.lowSince ??= at;
    // A price that is as old as the first low reading is the same reading again.
    const due = since(next.lowSince) && now.at > next.lowSince && (next.told === undefined || fall >= next.told + settings.coinFallAgainPercent);
    return due ? { coin: { ...next, told: fall }, told: fall, price: now.price } : { coin: next };
  }
  delete next.lowSince;
  if (fall < settings.coinFallPercent / 2) { next.backSince ??= at; if (since(next.backSince)) { delete next.told; delete next.backSince; } } else delete next.backSince;
  if (next.told === undefined) delete next.backSince;
  return { coin: next };
}
function coinText(address: string, c: GuardCoin, fall: number, price: number, at: string): string {
  const where = c.where.slice(0, MOST_WHERE).map(w => `${w.name} (${dollars(w.usd)})`), more = c.where.length - where.length;
  return [`A coin loses its price: ${c.symbol}`, `Wallet: ${address}`, `Price: ${amount(c, price)}, ${percent(fall)} under its usual ${amount(c, c.usual!.price)} of the last 7 days`,
    `You had about ${dollars(c.usd)} of it before the fall: ${where.join(', ')}${more > 0 ? ` and ${more} more` : ''}`, 'Behind a loan, its fall brings a forced sale closer.', `Observed: ${kyiv(at)} (Kyiv)`].join('\n');
}

/** One five-minute check: what it read of the loans, the prices of the coins, and every message that is due. */
export function advanceGuard(file: WalletGuardFile, on: { address: string; since: string }, check: { observations: PositionObservation[]; keyOf: (w: PositionWatch) => string; prices: CoinPrices }, at: string): { file: WalletGuardFile; told: number } {
  const old = of(file, on), next: GuardWallet = { ...old, loans: { ...old.loans } }, texts: string[] = [], now = Date.parse(at), late = (okAt: string) => now - Date.parse(okAt) >= BLIND;
  // 1. Loans that can't be read.
  const seen = check.observations.filter(o => o.watch.address === on.address && (o.watch.healthFactorBelow || o.watch.auto));
  for (const o of seen) {
    const key = check.keyOf(o.watch);
    if (o.status === 'inactive') delete next.loans[key];
    else if (o.status === 'ok') { if (o.metrics!.conditions['forced-sale-close'] === false && !o.metrics!.sale) delete next.loans[key]; else next.loans[key] = { label: `${o.metrics!.label} on ${networkNames[o.watch.network]}`, okAt: at, healthFactor: o.metrics!.healthFactor }; }
  }
  // A loan that is not watched any more was not asked for.
  const asked = new Set(seen.map(o => check.keyOf(o.watch))); for (const key of Object.keys(next.loans)) if (!asked.has(key)) delete next.loans[key];
  // No check ran for a while, and now these loans are read again. One that was closed meanwhile needs no message.
  const stood = Object.entries(old.loans).filter(([key, l]) => late(l.okAt) && next.loans[key]?.okAt === at).map(([, l]) => l);
  const blind = Object.values(next.loans).filter(l => late(l.okAt)), oldest = (list: { okAt: string }[]) => list.map(l => l.okAt).sort()[0]!;
  const lines = (list: { label: string; okAt: string; healthFactor: number | null }[]) => [...list.slice(0, MOST_PLACES).map(l => `• ${l.label}: health factor ${l.healthFactor === null ? 'unknown' : l.healthFactor.toFixed(4)} at ${kyiv(l.okAt)}`), ...(list.length > MOST_PLACES ? [`• and ${list.length - MOST_PLACES} more`] : [])];
  if (blind.length && !old.blind) {
    next.blind = { since: oldest(blind), toldAt: at };
    texts.push([`DeFiMon can’t see ${blind.length === 1 ? 'one of your loans' : `${blind.length} of your loans`}`, `Wallet: ${on.address}`, `Since ${kyiv(next.blind.since)} no reading worked, so no alert about a forced sale can come. Look at the lender yourself.`, ...lines(blind), `Observed: ${kyiv(at)} (Kyiv)`].join('\n'));
  } else if (!blind.length && (old.blind || stood.length)) {
    delete next.blind; const from = old.blind?.since ?? oldest(stood);
    texts.push(['DeFiMon sees your loans again', `Wallet: ${on.address}`, `It could not read them from ${kyiv(from)} to ${kyiv(at)} (Kyiv).`, ...lines(Object.values(next.loans))].join('\n'));
  }
  // 2. Lenders that could not be searched for new loans.
  const never = !Object.values(old.searched).some(last => last > on.since) && now - Date.parse(on.since) >= BLIND, unsearched = Object.entries(old.searched).filter(([place, last]) => placeOf(place) && now - Date.parse(last) >= SCAN_LATE).map(([place]) => placeOf(place)!);
  if (!never && !unsearched.length) delete next.unsearchedTold;
  else if (!old.unsearchedTold) {
    next.unsearchedTold = at; const by = new Map<NetworkId, string[]>(); for (const p of unsearched) by.set(p.network, [...(by.get(p.network) ?? []), p.protocol]);
    const list = [...by].slice(0, MOST_PLACES).map(([network, ids]) => `• ${networkNames[network]}: ${ids.length > 5 ? `${ids.length} lenders` : ids.join(', ')}`);
    texts.push(['DeFiMon can’t look for new loans', `Wallet: ${on.address}`, never ? `The wallet could not be read since you turned the switch on at ${kyiv(on.since)} (Kyiv).` : `For ${Math.round(SCAN_LATE / HOUR)} hours or more these lenders did not answer. A loan that you opened there since then is not watched:`, ...list, `Observed: ${kyiv(at)} (Kyiv)`].join('\n'));
  }
  // 3. Coins under their usual price.
  const steps = old.coins.map(c => advanceCoin(c, check.prices, at)), fell = steps.filter(s => s.told !== undefined).sort((a, b) => b.told! - a.told!); next.coins = steps.map(s => s.coin);
  // The same coin on two networks is one message.
  for (const name of new Set(fell.map(s => s.coin.symbol))) {
    const same = fell.filter(s => s.coin.symbol === name), [first] = same;
    texts.push(coinText(on.address, { ...first!.coin, usd: same.reduce((n, s) => n + s.coin.usd, 0), where: same.flatMap(s => s.coin.where).sort((a, b) => b.usd - a.usd) }, first!.told!, first!.price!, at));
  }
  const added = texts.map((text): GuardAlert => ({ id: createHash('sha256').update(JSON.stringify([on.address, on.since, at, text])).digest('hex'), type: 'guard', address: on.address, timestamp: at, text }));
  return { file: { ...keep(file, next), notifications: [...file.notifications, ...added].slice(-KEPT) }, told: added.length };
}
/** Wallets whose switch is off are forgotten. */
export const onlyGuarded = (file: WalletGuardFile, on: { address: string }[]): WalletGuardFile => ({ ...file, wallets: file.wallets.filter(w => on.some(o => o.address === w.address)) });
