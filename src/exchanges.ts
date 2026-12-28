import { riskLevelBands } from './app-config';
import type { BadDay, MarketFacts } from './bad-day';
import type { PoolMerkl } from './pools';
import type { Risk } from './types';
/**
 * One form for every exchange where a wallet trades with margin (docs/derivatives/derivatives-specification.md, "One form for every
 * exchange"). A reader fills it; net value, distance to a forced close, page and risk then work without new code.
 * All amounts are dollars at verified prices. Plus always means: to the wallet.
 */
export type ExchangeId = 'lighter' | 'lighter-robinhood' | 'aster' | 'arcus' | 'gmx' | 'boros' | 'veranta' | 'risex' | 'nado' | 'polymarket' | 'gains' | 'ostium';
export const exchangeNames = { lighter: 'Lighter', 'lighter-robinhood': 'Lighter on Robinhood Chain', aster: 'Aster', arcus: 'Arcus', gmx: 'GMX', boros: 'Boros', veranta: 'Veranta', risex: 'RISEx', nado: 'Nado', polymarket: 'Polymarket Perps', gains: 'Gains', ostium: 'Ostium' } as const satisfies Record<ExchangeId, string>;
export type ExchangeName = typeof exchangeNames[ExchangeId];
/** The network whose list of coins an exchange uses. RISE and Ink are not among DeFiMon's networks, so their coins go by name. */
export const exchangeNetworks = { lighter: 'Ethereum', 'lighter-robinhood': 'Robinhood Chain', aster: 'Binance Smart Chain', arcus: 'Robinhood Chain', gmx: 'Arbitrum', boros: 'Arbitrum', veranta: 'Base', risex: 'RISE', nado: 'Ink', polymarket: 'Polygon', gains: 'Arbitrum', ostium: 'Arbitrum' } as const satisfies Record<ExchangeId, string>;
/** Two exchanges of one company count as one when a company can fail. */
export const exchangeCompanies = { lighter: 'Lighter', 'lighter-robinhood': 'Lighter', aster: 'Aster', arcus: 'Arcus', gmx: 'GMX', boros: 'Boros', veranta: 'Veranta', risex: 'RISEx', nado: 'Nado', polymarket: 'Polymarket', gains: 'Gains', ostium: 'Ostium' } as const satisfies Record<ExchangeId, string>;
export const exchangeIds = Object.keys(exchangeNames) as ExchangeId[];
/** Exchanges where only shares of the pool are read, and no trades. */
export const poolsOnly = (id: ExchangeId) => id === 'gains' || id === 'ostium';
export const exchangeLogo = (id: ExchangeId) => id.replace('-robinhood', '');
export interface ExchangeCoin {
  symbol: string; /** Its contract, where it has one. */ address: string | null; /** Negative for a loan of the exchange. */ amount: number; priceUsd: number | null; valueUsd: number | null;
  /** The part of its value that stands behind the trades when the exchange checks for a forced close. 0 for a coin that lies beside them. */ backs: number;
  /** It follows the dollar, so a fall of the market does not change it. */ stable: boolean; /** Why it lies there, when it backs no trade. */ note?: string; /** The longest wait until it can be taken out, in days. */ waitDays?: number;
}
export interface ExchangeTrade {
  id: string; market: string; /** The coin, company or commodity whose price it follows. */ coin: string; kind: 'crypto' | 'other';
  side: 'long' | 'short'; size: number; /** What the whole position is worth: never net value. */ sizeUsd: number; entryPrice: number | null; markPrice: number;
  /** What closing it at the mark price would add to the coins of the account. */ valueUsd: number;
  /** Money that can only be lost with this trade, its result so far included. Null for cross margin, which all trades share. */ isolatedUsd: number | null;
  /** The least money this trade needs behind it. */ maintenanceUsd: number | null; /** The exchange's own price of the forced close. */ closePrice: number | null; leverage: number | null;
  /** Since opening. Null where the exchange does not say. */ priceUsd: number | null; fundingUsd: number | null;
  /** Funding now, for a year, as a fraction of the size; plus when this side receives it. */ fundingApr: number | null;
  /** `fundingUsd` and `fundingApr` hold the fee for borrowing too, and `fundingUsd` only what still waits: the rest was settled before. */ fundingWaits?: true;
  /** Put to one trade and still among the coins of the account, so `valueUsd` leaves it out. Money that is not dollars moves with its price. */ margin?: { symbol: string; usd: number; stable: boolean; /** It is the coin that the trade follows. */ sameCoin: boolean };
  /** A swap of a fixed rate against a funding rate. Its size is what the rates are counted on, and no price moves it. Long pays the fixed rate and receives the floating one. All rates are a year's, as fractions. */ swap?: { fixed: number | null; /** The fixed rate that the market asks now. */ now: number | null; floating: number | null; /** The market's rate at which it is closed by force. */ closes: number | null; /** Milliseconds. */ ends: number | null; sizeCoin: string };
  /** DeFiMon worked `closePrice` out from the exchange's own formula. */ closeWorkedOut?: true; /** Fee and price impact of closing it now. Shown and never taken off. */ closingCostUsd?: number | null; /** The market it is traded on. */ facts?: MarketFacts;
}
export interface ExchangeAccount {
  id: string; /** Null for the main account. */ name: string | null; coins: ExchangeCoin[]; trades: ExchangeTrade[];
  /** Funding and interest that have grown but are not booked yet. */ waitingUsd: number;
  /** Coins less loans, plus the value of the trades, plus what waits. This is the net value. */ equityUsd: number;
  /** The exchange's own total for the same things, to compare with. Null when it gives none. */ ownTotalUsd: number | null;
  /** What the trades would have lost on a bad day. Left out when the prices were not read. */ badDay?: BadDay;
  /** The last 30 days of trading: what it made, and what was put in less taken out. Null when the exchange does not say. */ month: { days: number; resultUsd: number; movedUsd: number } | null;
}
/** A pool share, a vault share or a stake: its own row, counted once and never as margin. */
export interface ExchangeShare {
  id: string; name: string; kind: 'pool' | 'vault' | 'stake'; url: string | null; /** Coins or shares, with their name. */ amount: number; symbol: string; valueUsd: number | null;
  /** Put in, for what is still there. */ paidUsd: number | null; /** The value less what was put in. */ resultUsd: number | null;
  /** How and when the money comes back, in words. */ wayOut: string; /** The longest it takes from asking until the money is there, in days; 0 at once. Left out when nobody says. */ waitDays?: number; /** Milliseconds; null when it is not locked. */ freeOn: number | null; notes: string[];
  /** The coin it is paid out in, whose price it follows. */ coin: string;
  /** The wallet coin that this share is, with its network: counted here and not again in the wallet. */ token?: { chain: string; address: string };
  /** What Merkl pays for holding it now. */ merkl?: PoolMerkl;
  /** What the pool holds for these shares, when it is more than dollars. */ holds?: { symbol: string; address: string; usd: number; stable: boolean }[];
  /** Shares of an account that holds one trade: what the wallet's part of that trade is worth. */ bet?: { coin: string; kind: 'crypto' | 'other'; side: 'long' | 'short'; sizeUsd: number; /** The move that closes it by force. */ room: number | null };
}
export interface ExchangeResult { exchange: ExchangeId; url: string; status: 'ok' | 'partial' | 'error'; updatedAt: string; warnings: string[]; accounts: ExchangeAccount[]; shares: ExchangeShare[] }

const sum = <T,>(all: readonly T[], f: (x: T) => number) => all.reduce((s, x) => s + f(x), 0);
const nearestOf = (all: readonly (number | null)[]) => all.reduce<number | null>((m, x) => x === null ? m : m === null ? x : Math.min(m, x), null);
export const equityOf = (a: Pick<ExchangeAccount, 'coins' | 'trades' | 'waitingUsd'>) => sum(a.coins, c => c.valueUsd ?? 0) + sum(a.trades, t => t.valueUsd) + a.waitingUsd;
export const signed = (t: Pick<ExchangeTrade, 'side' | 'sizeUsd'>) => t.side === 'long' ? t.sizeUsd : -t.sizeUsd;
/** Names of the exchanges where this wallet has something, Hyperliquid included. */
export const exchangesUsed = (p: { hyperliquid?: { accounts: unknown[] }; exchanges?: ExchangeResult[] }): string[] => [...p.hyperliquid?.accounts.length ? ['Hyperliquid'] : [], ...new Set((p.exchanges ?? []).filter(r => r.accounts.length || r.shares.length).map(r => exchangeCompanies[r.exchange]))];
/** Nobody can ask the owner for more than the account holds. */
export const accountValue = (a: Pick<ExchangeAccount, 'equityUsd'>) => Math.max(0, a.equityUsd);
export const exchangeValue = (r: ExchangeResult) => sum(r.accounts, accountValue) + sum(r.shares, s => s.valueUsd ?? 0);

/**
 * The coins of an account with the result of its open trades and what waits put to them: to the coin that backs the trade or that the
 * swap is counted in, and the rest to the largest dollar coin, where it is paid out.
 */
export function settledCoins(a: Pick<ExchangeAccount, 'coins' | 'trades' | 'waitingUsd'>): ExchangeCoin[] {
  const own = new Map<string, number>(); for (const t of a.trades) { const name = t.margin?.symbol ?? t.swap?.sizeCoin; if (name && a.coins.some(c => c.symbol === name && c.backs && c.priceUsd && c.valueUsd !== null)) own.set(name, (own.get(name) ?? 0) + t.valueUsd); }
  const put = (c: ExchangeCoin): ExchangeCoin => { const more = c.backs && c.priceUsd && c.valueUsd !== null ? own.get(c.symbol) : undefined; if (more === undefined) return c; own.delete(c.symbol); return { ...c, valueUsd: c.valueUsd! + more, amount: (c.valueUsd! + more) / c.priceUsd! }; };
  const placed = sum([...own.values()], x => x); return withRest(a.coins.map(put), sum(a.trades, t => t.valueUsd) - placed + a.waitingUsd);
}
function withRest(coins: ExchangeCoin[], open: number): ExchangeCoin[] {
  const main = coins.filter(c => c.stable && c.priceUsd && c.valueUsd !== null).sort((x, y) => Math.abs(y.valueUsd!) - Math.abs(x.valueUsd!))[0]; if (Math.abs(open) < 1e-9) return coins;
  if (!main) return [...coins, { symbol: 'USDC', address: null, amount: open, priceUsd: null, valueUsd: open, backs: 1, stable: true }];
  return coins.map(c => c === main ? { ...c, valueUsd: c.valueUsd! + open, amount: (c.valueUsd! + open) / c.priceUsd! } : c);
}

export function exchangeTotals(results: readonly ExchangeResult[] | null = []) {
  const all = results ?? [], every = all.flatMap(r => r.accounts.flatMap(a => a.trades)), trades = every.filter(t => !t.swap), swaps = every.filter(t => t.swap), missing = (r: ExchangeResult) => r.status !== 'ok' || r.accounts.some(a => a.coins.some(c => c.valueUsd === null)) || r.shares.some(s => s.valueUsd === null);
  const known = all.filter(r => r.status !== 'error');
  return {
    open: known.some(r => r.accounts.length || r.shares.length), partial: all.some(missing), hasKnown: known.length > 0, valueUsd: sum(known, exchangeValue),
    accountsUsd: sum(known, r => sum(r.accounts, accountValue)), sharesUsd: sum(known, r => sum(r.shares, s => s.valueUsd ?? 0)), positions: trades.length, exposureUsd: sum(trades, t => t.sizeUsd),
    longsUsd: sum(trades, t => t.side === 'long' ? t.sizeUsd : 0), shortsUsd: sum(trades, t => t.side === 'short' ? t.sizeUsd : 0), resultUsd: sum(every, t => t.valueUsd),
    /** Rate swaps are apart: no price moves them, so their size is no bet on prices. */ swaps: swaps.length, swapsUsd: sum(swaps, t => t.sizeUsd),
  };
}

/** One margin account in numbers: all trades that can be closed together. */
export interface MarginPool { equity: number; maintenance: number; /** Longs less shorts, together with margin coins whose price moves. */ net: number; /** Longs plus shorts. */ gross: number }
export interface Room { /** The smallest common fall and rise of all prices that ends in a forced close, as fractions. Null: a common move that way cannot do it. */ falls: number | null; rises: number | null; /** The move against every single trade at once that would do it. */ allWrong: number | null; label: Risk }
/** All margin accounts of one trading account together: the nearest forced close counts. */
export interface Rooms extends Room { pools: Room[]; nearest: number | null; /** Only rate swaps: the part of the account's money that they need. At 1 they are closed by force. */ used?: number | null }
/** The bands of the health factor: a fall of 1 − 1/1.1 = 9.1% is what a health factor of 1.1 allows. */
export function roomRisk(room: number | null): Risk {
  if (room === null) return 'unknown'; if (room <= 0) return 'liquidatable';
  const { highBelow, watchBelow } = riskLevelBands.standard; return room < 1 - 1 / highBelow ? 'high' : room < 1 - 1 / watchBelow ? 'watch' : 'lower';
}
/** The same formula as Lighter's own price of a forced close: E + N·x = M·(1 + x). */
export function roomOf(p: MarginPool): Room {
  const spare = p.equity - p.maintenance; if (!p.gross && !p.maintenance) return { falls: null, rises: null, allWrong: null, label: 'no-debt' };
  if (spare <= 0) return { falls: 0, rises: 0, allWrong: 0, label: 'liquidatable' };
  const slope = p.net - p.maintenance, x = slope ? -spare / slope : Infinity, falls = x < 0 && x > -1 ? -x : null, rises = x > 0 && Number.isFinite(x) ? x : null;
  return { falls, rises, allWrong: spare / (p.gross + p.maintenance), label: roomRisk(Math.min(falls ?? Infinity, rises ?? Infinity)) };
}
/** Trades with money of their own have a distance of their own. `unknown`: one of them gives none. */
export function roomsOf(pools: MarginPool[], alone: { side: 'long' | 'short'; room: number | null }[]): Rooms {
  const rooms = pools.map(roomOf), of = (side: 'long' | 'short') => alone.filter(t => t.side === side).map(t => t.room);
  const falls = nearestOf([...rooms.map(p => p.falls), ...of('long')]), rises = nearestOf([...rooms.map(p => p.rises), ...of('short')]), nearest = nearestOf([falls, rises]), allWrong = nearestOf([...rooms.map(p => p.allWrong), ...of('long'), ...of('short')]);
  // Without a common move that closes anything the account is far from it; a trade whose distance is missing is not known.
  return { pools: rooms, falls, rises, nearest, allWrong, label: nearest !== null ? roomRisk(nearest) : alone.some(t => t.room === null) ? 'unknown' : 'lower' };
}

export const swapsOnly = (a: ExchangeAccount) => a.trades.length > 0 && a.trades.every(t => t.swap);
const shared = (a: ExchangeAccount) => a.trades.filter(t => t.isolatedUsd === null);
/** What stands behind the trades that share the margin, and what they need. Null when a need is not known. */
export function marginOf(a: ExchangeAccount): MarginPool | null {
  const trades = shared(a), needs = trades.map(t => t.maintenanceUsd); if (needs.some(n => n === null)) return null;
  const isolated = sum(a.trades, t => t.isolatedUsd ?? 0), beside = sum(a.coins, c => (c.valueUsd ?? 0) * (1 - c.backs));
  return { equity: a.equityUsd - isolated - beside, maintenance: sum(needs, n => n!), net: sum(trades, signed) + sum(a.coins, c => c.stable ? 0 : (c.valueUsd ?? 0) * c.backs), gross: sum(trades, t => t.sizeUsd) };
}
/** The price at which this trade ends in a forced close if every other price stands still: the exchange's own, or worked out from the account. */
export function closeAt(a: ExchangeAccount, t: ExchangeTrade): { price: number; own: boolean } | null {
  if (t.swap) return null;
  if (t.closePrice !== null && t.closePrice > 0) return { price: t.closePrice, own: !t.closeWorkedOut };
  const m = t.isolatedUsd === null ? marginOf(a) : null, spare = t.isolatedUsd === null ? m && m.equity - m.maintenance : t.maintenanceUsd === null ? null : t.isolatedUsd - t.maintenanceUsd;
  if (spare === null || t.maintenanceUsd === null || !(t.sizeUsd > 0)) return null;
  const x = Math.max(0, spare) / (t.side === 'long' ? t.sizeUsd - t.maintenanceUsd : t.sizeUsd + t.maintenanceUsd), price = t.markPrice * (t.side === 'long' ? 1 - x : 1 + x);
  return price > 0 ? { price, own: false } : null;
}
/** How far the price is from the forced close of this one trade, as a fraction. */
export const tradeRoom = (t: { side: 'long' | 'short'; markPrice: number; closePrice: number | null }) => t.closePrice === null || !(t.closePrice > 0) || !(t.markPrice > 0) ? null : Math.max(0, (t.side === 'long' ? t.markPrice - t.closePrice : t.closePrice - t.markPrice) / t.markPrice);
export function exchangeRooms(a: ExchangeAccount): Rooms {
  // Rate swaps are counted in the coin that backs them, so no price brings a forced close nearer. Rates do.
  if (swapsOnly(a)) { const m = marginOf(a), used = m && (m.equity > 0 ? m.maintenance / m.equity : 1); return { pools: [], falls: null, rises: null, nearest: null, allWrong: null, label: roomRisk(used === null ? null : 1 - used), used }; }
  // A trade backed by BTC or ETH loses twice when prices fall, so it is counted like a small margin account of its own.
  const moving = (t: ExchangeTrade) => t.isolatedUsd !== null && t.maintenanceUsd !== null && !!t.margin && !t.margin.stable;
  const backed = a.trades.filter(moving).map((t): MarginPool => { const net = signed(t) + t.margin!.usd; return { equity: t.isolatedUsd!, maintenance: t.maintenanceUsd!, net, gross: t.margin!.sameCoin ? Math.abs(net) : t.sizeUsd + t.margin!.usd }; });
  const pool = marginOf(a), alone = a.trades.filter(t => t.isolatedUsd !== null && !moving(t)).map(t => ({ side: t.side, room: tradeRoom({ ...t, closePrice: closeAt(a, t)?.price ?? null }) }));
  if (!a.trades.length) return { pools: [], falls: null, rises: null, nearest: null, allWrong: null, label: 'no-debt' };
  const rooms = roomsOf([...pool && pool.gross > 0 ? [pool] : [], ...backed], alone); return pool ? rooms : { ...rooms, allWrong: null, label: 'unknown' };
}
