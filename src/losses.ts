import config from '../config/config.json' with { type: 'json' };
import rates from '../config/risk-rates.json' with { type: 'json' };
import tokens from '../config/token-matches.json' with { type: 'json' };
import { hyperliquidRooms, liquidationDistance, tradingUsdc, type HyperliquidResult } from './hyperliquid';
import { closeAt, exchangeCompanies, roomRisk, exchangeNames, exchangeRooms, marginOf, settledCoins, tradeRoom, type ExchangeName, type ExchangeResult } from './exchanges';
import type { FixedTerm } from './fixed-term';
import type { DebtLimit } from './treasury-loan';
import { forcedSaleCost, morphoPenalty, type ExchangeBand, type ForcedSaleRule } from './forced-sale';
import type { RiskBands } from './app-config';
import { limitsOf } from './risk-outlook';
import { fullPool, rateAfter, type FullPool, type LoanRateModel } from './loan-rate';
import { OWN_COIN, ethNetworks, networkNames } from './networks';
import type { BadDay, DayMoves, TradingDays } from './bad-day';
import type { PendleBaseAsset } from './pendle-safety';
import { allPools } from './uniswap';
import { shareCompany } from './shares';
import type { Asset, ChainName, Portfolio, Position, Risk } from './types';
import { leftAfter, shareName, wayOut, type WayOut } from './yieldbasis';
/**
 * "What could you lose?" (DeFiMon Manifest, section Risk). Three numbers for every position: what this kind of risk costs in
 * an average year, a bad case, and where the loss stops. They stand beside the risk label and never enter the statement.
 * The chances are measured averages for a type of coin (config/risk-rates.json), never a forecast for one coin.
 */
export const RISK_RATES = rates, LOSSES = config.losses;

/** What moves a coin's price: `stable` coins follow a currency, everything else follows BTC, ETH or the rest of crypto. */
export type Moves = 'stable' | 'BTC' | 'ETH' | 'other' | 'commodity';
export type Backing = 'cash' | 'treasuries' | 'fund' | 'credit' | 'crypto-loans' | 'hedged-trades' | 'defi' | 'reserve' | 'commodity' | 'algorithmic';
export interface CoinFacts { currency?: string; /** The coin that carries the risk: a Pendle part counts as the coin it is made of. */ coin: string; issuer: string | null; backing: Backing | null; moves: Moves; /** How far a stable coin fell in crypto’s worst month, in percent, when it did (measured, from the token list). */ crashFall?: number; /** The coin whose price it follows, when its name does not say it: kHYPE follows HYPE. */ follows?: string; /** A coin that earns: turning it into plain dollars can take days. */ savings?: true }
interface TokenGroup { _category?: string; _peg?: string; _follows?: string; _issuer?: string; _backing?: string; _crashFallPercent?: number }
const groups = tokens as unknown as Record<string, TokenGroup & Record<string, unknown>>;
const byContract = new Map<string, CoinFacts>(), bySymbol = new Map<string, CoinFacts>();
for (const [name, group] of Object.entries(groups)) {
  const symbol = name.split('#')[0], stable = group._category === 'Stablecoin' || group._category === 'Savings stablecoin';
  const facts: CoinFacts = { coin: symbol, ...(stable && group._peg ? { currency: group._peg } : {}), issuer: group._issuer ?? null, backing: (group._backing ?? null) as Backing | null, moves: stable ? 'stable' : group._backing === 'commodity' ? 'commodity' : group._peg?.endsWith('BTC') ? 'BTC' : group._peg?.endsWith('ETH') ? 'ETH' : 'other', ...(group._crashFallPercent ? { crashFall: group._crashFallPercent } : {}), ...(group._follows ? { follows: group._follows } : {}), ...(group._category === 'Savings stablecoin' ? { savings: true as const } : {}) };
  // Two groups can share a ticker. A name alone then says nothing, so it is only used when it is the plain one.
  if (!name.includes('#')) { bySymbol.set(symbol, facts); if (!bySymbol.has(symbol.toLowerCase())) bySymbol.set(symbol.toLowerCase(), facts); }
  for (const [network, chain] of Object.entries(networkNames)) { const address = group[network]; if (typeof address === 'string') byContract.set(`${chain}:${address.toLowerCase()}`, facts); }
}
/** A network's own coin: `native` in a wallet, or the address that lenders use for it. */
const isNative = (address: string) => address === 'native' || address.toLowerCase() === OWN_COIN;
/** "PT-sUSDx-25MAR2027", "YT USD3 (USDC)" and the like: the coin inside. */
const pendlePart = (symbol: string) => /^(PT|YT)[- ](.+?)(?:[- ]\d{1,2}[A-Z]{3}\d{4})?(?:\s*\(.*\))?$/.exec(symbol);
export function coinFacts(chain: ChainName, address: string, symbol: string, bases?: Map<string, PendleBaseAsset>): CoinFacts {
  if (isNative(address)) return { coin: symbol, issuer: chain === 'Arc' ? 'Circle' : null, backing: chain === 'Arc' ? 'cash' : null, moves: chain === 'Arc' ? 'stable' : ethNetworks.has(chain) ? 'ETH' : 'other' };
  const part = pendlePart(symbol), name = part ? bases?.get(`${chain}:${address.toLowerCase()}`)?.symbol ?? part[2] : symbol;
  const found = part ? bySymbol.get(name) ?? bySymbol.get(name.toLowerCase()) : byContract.get(`${chain}:${address.toLowerCase()}`);
  // The coin keeps the spelling people see in the position.
  return found ? { ...found, coin: found.coin.toLowerCase() === name.toLowerCase() ? name : found.coin } : { coin: name, issuer: null, backing: null, moves: 'other' };
}

/** What a coin is meant to be worth the same as (a currency, BTC or ETH), or null. Pendle parts have a price of their own. */
export function peggedTo(chain: ChainName, address: string): string | null {
  const c = isNative(address) ? coinFacts(chain, 'native', '') : byContract.get(`${chain}:${address.toLowerCase()}`); if (!c || pendlePart(c.coin)) return null;
  return c.moves === 'BTC' || c.moves === 'ETH' ? c.moves : c.moves === 'stable' ? c.currency ?? 'USD' : null;
}

export interface HeldCoin extends CoinFacts { symbol: string; usd: number; /** Share of its value a lender counts, when it backs a loan. */ limit: number; /** Bought yield ends at zero, so a broken coin takes all of it. */ yieldOnly?: boolean;
  /** A deposit that is lent to others: how much of it its pool could pay out now. Null when that is not known. */ free?: number | null }
/** One borrowed coin with the pool it comes from. */
export interface OwedLoan { coin: string; /** How many coins, and what one is worth. */ coins: number; price: number; /** What the lender charges a year, before rewards. */ rate: number | null; /** Null when the pool's rate model is not known: then nobody can say what the rate does next. */ model: LoanRateModel | null }
export type PieceKind = 'loan' | 'deposit' | 'wallet' | 'pool' | 'option' | 'trading';
/** `usd` of the coin is the size of the position; `room` is the move against it that closes it by force, or null when none is given. */
export interface Bet { coin: HeldCoin; side: 'long' | 'short'; room: number | null; /** The least money it needs behind it, in dollars. */ needs?: number;
  /** The margin account that it shares with other trades (`Piece.margins`). Such trades are closed together, so `room` is not used. */ pool?: number; /** Isolated: all that can be lost with it. */ most?: number; /** The coins of that money, when their price moves: they are among the piece's coins too, so what they lose is not lost again with the trade. */ margin?: HeldCoin }
/** Money that several trades share. `coins` are those in it whose price moves. */
export interface Margin { equity: number; coins: HeldCoin[] }
/** One position, or one coin in the wallet itself. */
export interface Piece {
  id: string; chain: ChainName | 'Hyperliquid' | ExchangeName; protocol: string | null; label: string; kind: PieceKind;
  /** Coins on an exchange that back no trade, so they can leave at once. */ idle?: true; /** The largest fall that this vault has had, as a fraction. */ vaultFall?: number;
  /** Open trading positions. They are not coins or loans: only the change of their price is won or lost. */ bets?: Bet[]; margins?: Margin[]; /** The smallest common price move that closes one of them by force. */ closesAfter?: number; /** Rate swaps: the part of the money behind them that they need. */ swapsUse?: number;
  /** Contracts that have to be sold or redeemed to leave, in the order of `coins`; one for a vault deposit or a pool share. */ tokens: string[];
  coins: HeldCoin[]; owed: HeldCoin[]; owned: number; debt: number; own: number;
  healthFactor: number | null; /** The health factors under which this loan is High risk and Watch closely, where interest or past prices were read (src/risk-outlook.ts). */ limits?: RiskBands; /** A deposit that its borrowers can't pay back in full, and the part they can. Only that part is in the figures here. */ unpaid?: { part: number }; /** Both sides follow the same thing (two dollar coins, two forms of ETH), so tighter bands apply. */ pegged?: boolean; /** Lost in a forced sale, as a share of the whole debt. Used where the lender's own rule is not known. */ saleCost: number; /** That rule, when it could be read (Manifest rule 94). */ saleRule?: ForcedSaleRule; /** Curve: its health is no health factor, so the fall that starts the exchange of the coins is given. */ band?: ExchangeBand;
  /** Puts sold, by the owner or by a vault for the owner's part: what the buyers may still demand if the coin falls. */ puts?: { coin: CoinFacts; symbol: string; quantity: number; strike: number; price: number }[];
  /** A share of a pool that borrows for all its owners (Manifest rule 54). `owed` is its part of that loan, which is not a debt of the owner: `debt` stays 0. */ pooled?: { coin: string; amount: number | null; way: WayOut; /** What is left after a sudden fall, on the pool's own curve. Null when it is not known. */ falls: number[] | null; gone: number | null };
  /** A loan or a claim with an end date. */ term?: FixedTerm; /** Closed when the debt passes a number of coins, whatever the collateral is worth. */ debtLimit?: DebtLimit;
  /** Interest a year at today's rates, before rewards. Null when a rate is not known. */ earns: number | null; costs: number | null; /** What the debt cost on average over the last 30 days, as a yearly rate before rewards. Null when that isn't known for every coin owed. */ monthRate?: number | null; /** The same debt as `owed`, coin by coin with its pool. */ loans?: OwedLoan[];
}
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const apr = (a: Asset): number | null => {
  const lending = a.supplyRate?.apr ?? null, growth = a.intrinsicSupplyRate?.apr ?? null;
  return lending === null && growth === null ? null : (lending ?? 0) + (growth ?? 0);
};
const monthRate = (owed: Asset[]): number | null => {
  const usd = owed.reduce((s, a) => s + a.borrowed * a.priceUsd!, 0);
  return usd > 0 && owed.every(a => finite(a.borrowRate30d)) ? owed.reduce((s, a) => s + a.borrowed * a.priceUsd! * a.borrowRate30d!, 0) / usd : null;
};
/** Morpho sells the whole loan at a set discount. Where a lender's own rule could not be read, the cost is an estimate from the settings. */
function saleCost(protocol: string, position: Position): number {
  const lltv = position.assets.find(a => a.supplied > 0 && a.liquidationThreshold)?.liquidationThreshold;
  return position.morphoMarket && lltv ? morphoPenalty(lltv) : LOSSES.forcedSalePercent / 100;
}
/** What a trade follows: shares of companies, metals and the like do not move with crypto. */
const betCoin = (name: string, kind: 'crypto' | 'other', usd: number): HeldCoin => ({ coin: name, issuer: null, backing: null, moves: kind === 'other' ? 'commodity' : name === 'BTC' || name === 'ETH' ? name : 'other', symbol: name, usd, limit: 0, ...(bySymbol.get(name)?.follows ? { follows: bySymbol.get(name)!.follows } : {}) });
/** One account that trades with margin, for the table on Risk assessment. */
export interface TradingAccount { id: string; name: string; note: string; own: number; longs: number; shorts: number; falls: number | null; rises: number | null; /** The move against every trade at once that would do it. */ allWrong: number | null; label: Risk; /** Swaps of rates, which no price closes: their size and the part of the money that they need. */ swaps?: { usd: number; used: number | null };
  /** What the trades that share the margin can lose before the exchange closes them. Null when each has money of its own, or a need is not known. */ spare: number | null; /** Longs less shorts, with coins in the account whose price moves. */ net: number; /** Its largest trade. */ biggest: { coin: string; side: 'long' | 'short'; usd: number } | null; /** What its trades lose on a bad day. Left out when the prices were not read. */ badDay?: BadDay }
/** The move that would cost half of an account's money: of all prices together, and of its largest trade alone. As fractions; null when a move cannot do it. A forced close can come first. */
export function halfGone(a: Pick<TradingAccount, 'own' | 'net' | 'biggest' | 'falls' | 'rises'>) {
  const at = (usd: number) => { const x = usd ? a.own / 2 / Math.abs(usd) : Infinity; return Number.isFinite(x) && x > 0 && (usd < 0 || x < 1) ? x : null; }, up = a.net < 0, together = at(a.net), closes = up ? a.rises : a.falls;
  return { up, together: closes !== null && (together === null || closes < together) ? closes : together, closesFirst: closes !== null && (together === null || closes < together), alone: a.biggest && at(a.biggest.side === 'long' ? a.biggest.usd : -a.biggest.usd) };
}
const biggestOf = <T extends { side: 'long' | 'short'; coin: string }>(list: T[], usd: (x: T) => number): TradingAccount['biggest'] => { const t = [...list].sort((a, b) => usd(b) - usd(a))[0]; return t ? { coin: t.coin, side: t.side, usd: usd(t) } : null; };
export function tradingAccounts(portfolio: Portfolio): TradingAccount[] {
  const rate = portfolio.hyperliquid?.usdcUsd, of = (list: { side: 'long' | 'short' }[], side: 'long' | 'short', usd: (x: never) => number) => list.reduce((s, x) => s + (x.side === side ? usd(x as never) : 0), 0);
  const own: TradingAccount[] = !rate ? [] : portfolio.hyperliquid!.accounts.filter(a => a.perps.length).map(a => {
    const r = hyperliquidRooms(a), size = (p: { valueUsdc: number }) => p.valueUsdc * rate, used = a.pools.filter((_, i) => a.perps.some(p => p.pool === i)), moving = a.balances.reduce((s, b) => s + (b.symbol === 'USDC' ? 0 : b.valueUsdc ?? 0), 0) * rate;
    return { id: `Hyperliquid:${a.address}`, name: 'Hyperliquid', note: a.name ?? 'Main account', own: tradingUsdc(a) * rate, longs: of(a.perps, 'long', size), shorts: of(a.perps, 'short', size), falls: r.falls, rises: r.rises, allWrong: r.allWrong, label: r.label,
      spare: used.length ? used.reduce((s, p) => s + Math.max(0, p.equityUsdc - p.needsUsdc), 0) * rate : null, net: of(a.perps, 'long', size) - of(a.perps, 'short', size) + moving, biggest: biggestOf(a.perps, size), ...(a.badDay ? { badDay: a.badDay } : {}) };
  });
  const others = (portfolio.exchanges ?? []).flatMap((r): TradingAccount[] => {
    const size = (t: { sizeUsd: number }) => t.sizeUsd, name = exchangeNames[r.exchange];
    return [...r.accounts.filter(a => a.trades.length).map(a => { const x = exchangeRooms(a), bets = a.trades.filter(t => !t.swap), swaps = a.trades.filter(t => t.swap); return { id: `${name}:${a.id}`, name, note: a.name ?? 'Main account', own: Math.max(0, a.equityUsd), longs: of(bets, 'long', size), shorts: of(bets, 'short', size), falls: x.falls, rises: x.rises, allWrong: x.allWrong, label: x.label,
        spare: a.trades.some(t => t.isolatedUsd === null) ? (m => m && Math.max(0, m.equity - m.maintenance))(marginOf(a)) : null, net: of(bets, 'long', size) - of(bets, 'short', size) + a.coins.reduce((s, c) => s + (c.stable ? 0 : c.valueUsd ?? 0), 0), biggest: biggestOf(bets, size), ...(a.badDay ? { badDay: a.badDay } : {}), ...(swaps.length ? { swaps: { usd: swaps.reduce((s, t) => s + t.sizeUsd, 0), used: x.used ?? null } } : {}) }; }),
      ...r.shares.flatMap(s => { const b = s.bet; return b && s.valueUsd ? [{ id: `${name}:${s.id}`, name, note: `Shares of an account: ${s.name}`, own: s.valueUsd, longs: b.side === 'long' ? b.sizeUsd : 0, shorts: b.side === 'short' ? b.sizeUsd : 0, falls: b.side === 'long' ? b.room : null, rises: b.side === 'short' ? b.room : null, allWrong: b.room, label: roomRisk(b.room), spare: null, net: b.side === 'long' ? b.sizeUsd : -b.sizeUsd, biggest: { coin: b.coin, side: b.side, usd: b.sizeUsd } }] : []; })];
  });
  return [...own, ...others].sort((a, b) => Math.min(a.falls ?? Infinity, a.rises ?? Infinity) - Math.min(b.falls ?? Infinity, b.rises ?? Infinity));
}
/** Trading positions, coins, vaults, loans and staked HYPE on Hyperliquid. Open positions change the USDC balance, so their size is neither owned nor owed. */
function hyperliquidPieces(result: HyperliquidResult | undefined): Piece[] {
  const out: Piece[] = [], rate = result?.usdcUsd; if (!result || !rate) return out;
  const facts = (symbol: string, evm: string | null): CoinFacts => ({ ...((evm ? byContract.get(`HyperEVM:${evm}`) : undefined) ?? (symbol === 'USDC' ? bySymbol.get('USDC') : undefined) ?? { issuer: null, backing: null, moves: 'other' as const }), coin: symbol });
  const coin = (symbol: string, evm: string | null, usdc: number, limit = 0): HeldCoin => ({ ...facts(symbol, evm), symbol, usd: usdc * rate, limit }), sum = (list: HeldCoin[]) => list.reduce((s, c) => s + c.usd, 0);
  const plain = { chain: 'Hyperliquid' as const, protocol: 'Hyperliquid', tokens: [], saleCost: LOSSES.forcedSalePercent / 100, earns: null, costs: null };
  for (const a of result.accounts) {
    const id = `Hyperliquid:${a.address}`, of = a.name ? ` (${a.name})` : '', own = tradingUsdc(a) * rate;
    const coins = a.balances.filter(b => (b.valueUsdc ?? 0) > 0).map(b => coin(b.symbol, b.evmAddress, b.valueUsdc!)), margins = a.pools.map((p): Margin => ({ equity: p.equityUsdc * rate, coins: p.balances ? [...coins] : [] })), rooms = hyperliquidRooms(a), owed = a.balances.filter(b => (b.valueUsdc ?? 0) < 0).map(b => coin(b.symbol, b.evmAddress, -b.valueUsdc!)), bets: Bet[] = [];
    if (a.perpUsdc > 0) coins.push(coin('USDC', null, a.perpUsdc));
    for (const p of a.perps) bets.push({ coin: betCoin(p.coin, p.kind, p.valueUsdc * rate), side: p.side, needs: p.needsUsdc * rate, ...(p.pool === null ? { room: liquidationDistance(p), most: p.marginUsdc * rate } : { room: null, pool: p.pool }) });
    if (own > 0) out.push({ ...plain, id: `${id}:trading`, label: `${a.perps.length ? 'Trading account' : 'Coins'}${of}`, kind: a.perps.length ? 'trading' : owed.length ? 'loan' : 'deposit', coins, owed, owned: own + sum(owed), debt: sum(owed), own, healthFactor: null, ...(a.perps.length ? {} : { idle: true as const }), ...(bets.length ? { bets, margins } : {}), ...(rooms.nearest === null ? {} : { closesAfter: rooms.nearest }) });
    for (const v of a.vaults) out.push({ ...plain, id: `${id}:${v.address}`, label: v.name ?? 'Vault', kind: 'deposit', coins: [coin('USDC', null, v.equityUsdc)], owed: [], owned: v.equityUsdc * rate, debt: 0, own: v.equityUsdc * rate, healthFactor: null, ...(v.month?.largestFall ? { vaultFall: v.month.largestFall } : {}) });
    if (a.staked?.valueUsdc) out.push({ ...plain, id: `${id}:staked`, label: `Staked HYPE${of}`, kind: 'deposit', coins: [coin('HYPE', null, a.staked.valueUsdc)], owed: [], owned: a.staked.valueUsdc * rate, debt: 0, own: a.staked.valueUsdc * rate, healthFactor: null });
    if (a.mode !== 'portfolio-margin' && a.loans.some(l => l.suppliedUsdc)) {
      const lent = a.loans.filter(l => l.suppliedUsdc).map(l => coin(l.symbol, l.evmAddress, l.suppliedUsdc!, l.ltv ?? 0)), borrowed = a.loans.filter(l => l.borrowedUsdc).map(l => coin(l.symbol, l.evmAddress, l.borrowedUsdc!));
      out.push({ ...plain, id: `${id}:lending`, label: `Lending${of}`, kind: borrowed.length ? 'loan' : 'deposit', coins: lent, owed: borrowed, owned: sum(lent), debt: sum(borrowed), own: sum(lent) - sum(borrowed), healthFactor: borrowed.length ? a.loanHealthFactor : null });
    }
  }
  return out;
}
/** The same for every exchange in the common form (src/exchanges.ts). */
function exchangePieces(results: readonly ExchangeResult[] = []): Piece[] {
  const out: Piece[] = [], sum = (list: HeldCoin[]) => list.reduce((s, c) => s + c.usd, 0);
  for (const r of results) {
    const chain = exchangeNames[r.exchange], plain = { chain, protocol: exchangeCompanies[r.exchange], tokens: [], saleCost: LOSSES.forcedSalePercent / 100, earns: null, costs: null, healthFactor: null };
    const coin = (symbol: string, stable: boolean, usd: number): HeldCoin => ({ ...(bySymbol.get(symbol) ?? { issuer: null, backing: null, moves: stable ? 'stable' as const : symbol === 'BTC' || symbol === 'ETH' ? symbol : 'other' as const }), coin: symbol, symbol, usd, limit: 0 });
    for (const a of r.accounts) {
      const own = Math.max(0, a.equityUsd), of = a.name ? ` (${a.name})` : '', settled = settledCoins(a), coins = settled.filter(c => (c.valueUsd ?? 0) > 0).map(c => coin(c.symbol, c.stable, c.valueUsd!)), owed = settled.filter(c => (c.valueUsd ?? 0) < 0).map(c => coin(c.symbol, c.stable, -c.valueUsd!)); if (!(own > 0)) continue;
      const pool = marginOf(a), alone = a.trades.reduce((s, t) => s + (t.isolatedUsd ?? 0), 0), rooms = exchangeRooms(a), margins: Margin[] = [{ equity: pool?.equity ?? own - alone, coins: a.coins.filter(c => !c.stable && (c.valueUsd ?? 0) * c.backs > 0).map(c => coin(c.symbol, false, c.valueUsd! * c.backs)) }];
      const bets = a.trades.filter(t => !t.swap).map((t): Bet => ({ coin: betCoin(t.coin, t.kind, t.sizeUsd), side: t.side, ...(t.maintenanceUsd === null ? {} : { needs: t.maintenanceUsd }), ...(t.isolatedUsd === null ? { room: null, pool: 0 } : { room: tradeRoom({ ...t, closePrice: closeAt(a, t)?.price ?? null }), most: Math.max(0, t.isolatedUsd), ...(t.margin && !t.margin.stable ? { margin: coin(t.margin.symbol, false, Math.max(0, t.isolatedUsd)) } : {}) }) }));
      out.push({ ...plain, id: `${chain}:${a.id}`, label: `${a.trades.length ? 'Trading account' : 'Coins'}${of}`, kind: a.trades.length ? 'trading' : owed.length ? 'loan' : 'deposit', coins, owed, owned: own + sum(owed), debt: sum(owed), own, ...(a.trades.length ? {} : { idle: true as const }), ...(bets.length ? { bets, margins } : {}), ...(rooms.nearest === null ? {} : { closesAfter: rooms.nearest }), ...(typeof rooms.used === 'number' ? { swapsUse: rooms.used } : {}) });
    }
    for (const s of r.shares) if (s.valueUsd !== null && s.valueUsd > 0) {
      const base = { ...plain, id: `${chain}:${s.id}`, label: s.name, owed: [], owned: s.valueUsd, debt: 0, own: s.valueUsd };
      if (s.bet) out.push({ ...base, kind: 'trading', coins: [coin('USDG', true, s.valueUsd)], bets: [{ coin: betCoin(s.bet.coin, s.bet.kind, s.bet.sizeUsd), side: s.bet.side, room: s.bet.room, most: s.valueUsd }], ...(s.bet.room === null ? {} : { closesAfter: s.bet.room }) });
      else out.push({ ...base, kind: 'deposit', coins: s.holds?.length ? s.holds.map(h => coin(h.symbol, h.stable, h.usd)) : [coin(s.coin, s.kind !== 'stake', s.valueUsd)] });
    }
  }
  return out;
}
export function pieces(portfolio: Portfolio, bases?: Map<string, PendleBaseAsset>): Piece[] {
  const out: Piece[] = [], first = Object.values(networkNames).find(n => n === portfolio.chain) ?? 'Ethereum';
  const held = (chain: ChainName, address: string, symbol: string, usd: number, limit = 0): HeldCoin => ({ ...coinFacts(chain, address, symbol, bases), symbol, usd, limit, ...(/^YT[- ]/.test(symbol) ? { yieldOnly: true } : {}) });
  for (const protocol of portfolio.protocols) for (const position of protocol.positions) {
    if (!finite(position.suppliedUsd) || !finite(position.debtUsd) || !(position.suppliedUsd > 0)) continue;
    const chain = protocol.chain ?? first, priced = position.assets.filter(a => finite(a.priceUsd));
    // A coin whose limit could not be read counts like the others behind the loan. That is exact for one coin, and when all of them fall together.
    const limits = priced.filter(a => a.collateral && a.supplied > 0).map(a => a.liquidationThreshold ?? a.lltv), known = limits.every(l => l !== undefined), limitOf = (a: Asset) => !a.collateral ? 0 : known ? a.liquidationThreshold ?? a.lltv ?? 0 : 1;
    // A deposit in a savings vault carries the vault's risk, whatever coin the deposit is counted in.
    const receipts = position.debtUsd > 0 || priced.length !== 1 ? [] : [...new Set((position.receiptTokens ?? []).map(r => byContract.get(`${chain}:${r.toLowerCase()}`)).filter(f => f !== undefined))];
    const coins = priced.filter(a => a.supplied > 0).map(a => ({ ...held(chain, a.address, a.symbol, a.supplied * a.priceUsd!, limitOf(a)), ...(receipts.length === 1 ? receipts[0] : {}), ...(a.poolFree === undefined ? {} : { free: a.poolFree === null ? null : Math.min(a.supplied, a.poolFree) * a.priceUsd! }) })), owed = priced.filter(a => a.borrowed > 0).map(a => held(chain, a.address, a.symbol, a.borrowed * a.priceUsd!));
    const market = position.marketAddress, vault = market && position.receiptTokens?.some(r => r.toLowerCase() === market.toLowerCase()) ? market : null;
    const yearly = (list: Asset[], amount: (a: Asset) => number, rate: (a: Asset) => number | null) => list.reduce<number | null>((s, a) => { const r = rate(a); return s === null || r === null ? null : s + amount(a) * a.priceUsd! * r; }, 0);
    out.push({
      id: `${chain}:${position.id}`, chain, protocol: protocol.name, label: position.label, kind: position.debtUsd > 0 ? 'loan' : 'deposit', tokens: vault ? [vault.toLowerCase()] : priced.filter(a => a.supplied > 0).map(a => a.address.toLowerCase()), coins, owed, owned: position.suppliedUsd, debt: position.debtUsd, own: position.suppliedUsd - position.debtUsd,
      healthFactor: position.debtUsd > 0 ? position.healthFactor : null, ...(position.riskBands === 'pegged' ? { pegged: true } : {}), ...(position.riskBands || position.riskOutlook ? { limits: limitsOf(position) } : {}), ...(position.term ? { term: position.term } : {}), ...(position.debtLimit ? { debtLimit: position.debtLimit } : {}), ...(position.covered && position.covered.part !== null && position.covered.part < 1 ? { unpaid: { part: position.covered.part } } : {}), saleCost: saleCost(protocol.id, position), ...(position.forcedSale ? { saleRule: position.forcedSale } : {}), ...(position.debtUsd > 0 && position.exchangeBand ? { band: position.exchangeBand } : {}),
      earns: yearly(priced.filter(a => a.supplied > 0), a => a.supplied, apr), costs: yearly(priced.filter(a => a.borrowed > 0), a => a.borrowed, a => a.borrowRate?.apr ?? null),
      ...(position.debtUsd > 0 ? { monthRate: monthRate(priced.filter(a => a.borrowed > 0)), loans: priced.filter(a => a.borrowed > 0).map(a => ({ coin: a.symbol, coins: a.borrowed, price: a.priceUsd!, rate: a.borrowRate?.apr ?? null, model: a.loanRate ?? null })) } : {}),
    });
  }
  const plain = { owed: [], debt: 0, healthFactor: null, saleCost: 0, earns: null, costs: null };
  for (const wallet of portfolio.wallets ?? []) for (const t of wallet.tokens) {
    if (t.excludedReason || !finite(t.valueUsd) || !(t.valueUsd > 0)) continue;
    const lp = t.pendleLp?.assets.filter(a => finite(a.valueUsd) && a.valueUsd > 0) ?? [], parts = lp.reduce((s, a) => s + a.valueUsd!, 0);
    const coins = parts > 0 ? lp.map(a => held(wallet.chain, a.address, a.symbol, a.valueUsd! / parts * t.valueUsd!)) : [held(wallet.chain, t.address, t.symbol, t.valueUsd)];
    out.push({ ...plain, id: `${wallet.chain}:${t.address}`, chain: wallet.chain, protocol: t.pendleLp || t.pendle ? 'Pendle' : null, label: t.symbol, kind: t.pendleLp ? 'pool' : t.pendle ? 'deposit' : 'wallet', tokens: [t.address.toLowerCase()], coins, owned: t.valueUsd, own: t.valueUsd });
  }
  for (const r of allPools(portfolio)) for (const p of r.positions) if (finite(p.netValueUsd) && p.netValueUsd > 0 && p.share) {
    const puts = p.share.options.flatMap(o => o.put && !o.used && finite(o.strikeUsd) && finite(o.priceUsd) ? [{ coin: coinFacts(r.chain, o.address, o.symbol), symbol: o.symbol, quantity: o.quantity, strike: o.strikeUsd, price: o.priceUsd }] : []);
    out.push({ ...plain, id: `${r.chain}:${p.id}`, chain: r.chain, protocol: shareCompany(r), label: p.name ?? r.name, kind: 'pool', tokens: p.tokens.map(t => t.address.toLowerCase()), coins: p.tokens.filter(t => finite(t.valueUsd)).map(t => held(r.chain, t.address, t.symbol, t.valueUsd!)), owned: p.netValueUsd, own: p.netValueUsd, ...(puts.length ? { puts } : {}) });
  } else if (finite(p.netValueUsd) && p.netValueUsd > 0 && p.loan) {
    const side = (sign: 1 | -1) => p.tokens.filter(t => finite(t.valueUsd) && t.valueUsd * sign > 0).map(t => held(r.chain, t.address, t.symbol, t.valueUsd! * sign));
    out.push({ ...plain, id: `${r.chain}:${p.id}`, chain: r.chain, protocol: r.name, label: shareName(p), kind: 'pool', tokens: p.tokens.filter(t => (t.valueUsd ?? 0) > 0).map(t => t.address.toLowerCase()), coins: side(1), owed: side(-1), owned: p.netValueUsd, own: p.netValueUsd, pooled: { coin: p.loan.coin, amount: p.loan.amount, way: wayOut(p)!, falls: p.loan.falls ?? null, gone: p.loan.gone ?? null } });
  } else if (finite(p.netValueUsd) && p.netValueUsd > 0) out.push({ ...plain, id: `${r.chain}:${p.id}`, chain: r.chain, protocol: r.exchange === 'uniswap' ? 'Uniswap' : r.name, label: p.tokens.map(t => t.symbol).join(' / '), kind: 'pool', tokens: p.tokens.map(t => t.address.toLowerCase()), coins: p.tokens.filter(t => finite(t.valueUsd)).map(t => held(r.chain, t.address, t.symbol, t.valueUsd! + (t.feesUsd ?? 0))), owned: p.netValueUsd, own: p.netValueUsd });
  out.push(...hyperliquidPieces(portfolio.hyperliquid), ...exchangePieces(portfolio.exchanges));
  const seen = new Set<string>();
  for (const r of portfolio.rysk ?? []) for (const p of r.positions) {
    if (p.state === 'settled' || seen.has(p.id) || !finite(p.netUsd) || !(p.netUsd > 0)) continue; seen.add(p.id);
    const facts = coinFacts(r.chain, p.underlying.address, p.underlying.symbol);
    out.push({ ...plain, id: `${r.chain}:${p.id}`, chain: r.chain, protocol: 'Rysk', label: `${p.underlying.symbol} ${p.put ? 'put' : 'call'} sold`, kind: 'option', tokens: [p.collateral.address.toLowerCase()], coins: [held(r.chain, p.collateral.address, p.collateral.symbol, p.netUsd)], owned: p.netUsd, own: p.netUsd,
      ...(p.put && finite(p.strikeUsd) && finite(p.underlying.priceUsd) ? { puts: [{ coin: facts, symbol: p.underlying.symbol, quantity: p.quantity, strike: p.strikeUsd, price: p.underlying.priceUsd }] } : {}) });
  }
  return out;
}

/** The coin whose price this one follows: WBTC follows BTC, kHYPE follows HYPE, 1000PEPE and kPEPE are PEPE by the thousand. */
export function followed(c: Pick<HeldCoin, 'coin' | 'moves' | 'follows'>, traded = false): string {
  if (c.moves === 'BTC' || c.moves === 'ETH') return c.moves; if (c.follows) return c.follows;
  if (!traded) return c.coin;
  const name = c.coin.replace(/^(?:1000+|k(?=[A-Z]))/, ''); return name === 'GOLD' ? 'XAU' : name === 'SILVER' ? 'XAG' : name;
}

export interface FallResult { /** Lost to prices, then on top of it to forced sales; together never more than your own money. */ prices: number; sales: number; loss: number; /** Won instead: a short when prices fall, a long when they rise. */ gain: number; forcedSale: boolean; healthFactor: number | null }
/** 0.1 = the coin falls 10%, −0.1 = it rises 10%. `owed` tells a coin that is owed from one that is held. */
export type Fall = (coin: HeldCoin, owed: boolean) => number;
/** Curve sells the coins behind a loan bit by bit between two prices: the part that is done after this fall, over zero from the moment it starts. */
function exchanged(piece: Piece, band: ExchangeBand, fall: Fall): number {
  const [held] = piece.coins, [owed] = piece.owed; if (!held || !owed) return 0;
  const room = 1 - fall(owed, true), down = room > 0 ? 1 - (1 - fall(held, false)) / room : 0;
  return down < band.start ? 0 : Math.max(1e-6, Math.min(1, band.end > band.start ? (down - band.start) / (band.end - band.start) : 1));
}
/** What a piece loses when each coin falls by `fall(coin)`, if the lender's price falls with it and nobody reacts. */
export function afterFall(piece: Piece, fall: Fall): FallResult {
  const cut = (list: HeldCoin[], owed: boolean) => list.reduce((s, c) => s + c.usd * fall(c, owed), 0);
  const covered = (f: Fall) => piece.coins.reduce((s, c) => s + c.usd * c.limit * (1 - f(c, false)), 0);
  const owedAfter = piece.debt - cut(piece.owed, true), before = covered(() => 0);
  const healthFactor = piece.healthFactor === null || !piece.debt || !before || piece.debtLimit ? piece.healthFactor : piece.healthFactor * covered(fall) / before / (owedAfter / piece.debt);
  const option = (piece.puts ?? []).reduce((s, p) => s + p.quantity * (Math.max(0, p.strike - p.price * (1 - fall({ ...piece.coins[0], ...p.coin }, false))) - Math.max(0, p.strike - p.price)), 0);
  // Trades with money of their own stop there. Trades that share a margin account are closed together, and then all of it is gone.
  const against = (b: Bet) => (b.side === 'long' ? 1 : -1) * fall(b.coin, false), lostOn = (b: Bet) => b.coin.usd * against(b), mostOf = (b: Bet) => b.most === undefined ? undefined : Math.max(0, b.most - (b.margin ? b.margin.usd * fall(b.margin, false) : 0)), own1 = (piece.bets ?? []).filter(b => b.pool === undefined);
  const shut = own1.filter(b => b.room !== null && against(b) > 0 && against(b) >= b.room), alone = own1.reduce((s, b) => s + (shut.includes(b) ? mostOf(b) ?? lostOn(b) : Math.min(mostOf(b) ?? Infinity, lostOn(b))), 0);
  const pools = (piece.margins ?? []).map((m, i) => { const trades = (piece.bets ?? []).filter(b => b.pool === i), moved = trades.reduce((s, b) => s + lostOn(b), 0), needs = trades.reduce((s, b) => s + (b.needs ?? 0) * (1 - fall(b.coin, false)), 0), coins = cut(m.coins, false); return { moved, extra: needs > 0 && m.equity - coins - moved <= needs ? m.equity - coins - moved : null }; });
  const bets = alone + pools.reduce((s, p) => s + p.moved + Math.min(0, p.extra ?? 0), 0), taken = pools.reduce((s, p) => s + Math.max(0, p.extra ?? 0), 0), closed = shut.length > 0 || pools.some(p => p.extra !== null);
  // A pool with a loan inside buys more of the coin on the way down, so its own curve says what is left.
  const pooled = piece.pooled?.falls && piece.coins[0] ? (piece.coins.reduce((s, c) => s + c.usd, 0) - piece.owed.reduce((s, c) => s + c.usd, 0)) * (1 - leftAfter(piece.pooled.falls, piece.pooled.gone, fall(piece.coins[0], false))) : null;
  const own = Math.max(0, piece.own), change = pooled ?? cut(piece.coins, false) - cut(piece.owed, true) + option + bets, prices = Math.min(own, Math.max(0, change));
  const sale = piece.band ? exchanged(piece, piece.band, fall) : healthFactor !== null && healthFactor < 1 && piece.debt > 0 ? 1 : 0, called = sale > 0, forcedSale = called || closed;
  const cost = !called ? 0 : piece.saleRule ? forcedSaleCost(piece.saleRule, healthFactor ?? 1, owedAfter, piece.coins.reduce((s, c) => s + (c.limit > 0 ? c.usd * (1 - fall(c, false)) : 0), 0)) * sale : owedAfter * piece.saleCost, sales = Math.min(own - prices, cost + taken);
  return { prices, sales, loss: prices + sales, gain: Math.max(0, -change - sales), forcedSale, healthFactor };
}
/** All positions together. What one wins is set against what another loses, so a hedge counts. */
export function totalFall(all: Piece[], fall: Fall) {
  const t = all.reduce((t, p) => { const r = afterFall(p, fall); return { prices: t.prices + r.prices, sales: t.sales + r.sales, gain: t.gain + r.gain, forcedSales: t.forcedSales + (r.forcedSale ? 1 : 0) }; }, { prices: 0, sales: 0, gain: 0, forcedSales: 0 });
  return { prices: Math.max(0, t.prices - t.gain), sales: t.sales, loss: Math.max(0, t.prices + t.sales - t.gain), forcedSales: t.forcedSales };
}
type Month = { fallPercent: { BTC: number; ETH: number; other: number } };
export const monthFall = (month: Month): Fall => (c, owed) => c.moves === 'stable' ? month === rates.worstMonth && !owed ? (c.crashFall ?? 0) / 100 : 0 : c.moves === 'commodity' ? 0 : month.fallPercent[c.moves] / 100;
/** Prices rise as in the best months. Only a wallet that is short, or owes coins, loses then. */
export const monthRise: Fall = c => c.moves === 'stable' || c.moves === 'commodity' ? 0 : -rates.risingMonth.risePercent[c.moves] / 100;
/** Open trading positions in these coins: long ones less short ones. */
export const betsUsd = (p: Piece, of: (c: HeldCoin) => boolean) => (p.bets ?? []).reduce((s, b) => s + (of(b.coin) ? (b.side === 'long' ? 1 : -1) * b.coin.usd : 0), 0);
/** Coins whose price moves with crypto. */
export const isCrypto = (c: CoinFacts) => c.moves === 'BTC' || c.moves === 'ETH' || c.moves === 'other';

/** Backed by cash or short government paper, or not. A coin whose backing DeFiMon does not know counts as not. */
export const cashBacked = (c: CoinFacts) => c.backing === 'cash' || c.backing === 'treasuries' || c.backing === 'fund';
/** A coin's own break: only coins that promise a value have a measured chance. */
const canBreak = (c: CoinFacts) => c.moves === 'stable';
/** What the piece loses if this one coin breaks. A loan backed by it is closed, and that takes all of your own money in it once the fall passes your cushion. */
export function breakLoss(piece: Piece, coin: string): number {
  const usd = piece.coins.reduce((s, c) => s + (c.coin === coin && canBreak(c) ? c.usd * (c.yieldOnly ? 1 : rates.coinBreak.lostPercent / 100) : 0), 0);
  return Math.max(0, Math.min(piece.own, usd));
}
export interface Range { value: number; low: number; high: number }
const add = (a: Range, b: Range): Range => ({ value: a.value + b.value, low: a.low + b.low, high: a.high + b.high });
const of = (usd: number, chance: { percentAYear: number; low: number; high: number }): Range => ({ value: usd * chance.percentAYear / 100, low: usd * chance.low / 100, high: usd * chance.high / 100 });
const none: Range = { value: 0, low: 0, high: 0 };
/** Chance of failure in a year × share lost × your money in it: broken coins, and hacks when the money sits in a protocol. */
export function usualLoss(piece: Piece): Range {
  const own = Math.max(0, piece.own); let sum = piece.protocol ? of(own, rates.hack) : none;
  for (const coin of new Set(piece.coins.filter(canBreak).map(c => c.coin))) sum = add(sum, of(breakLoss(piece, coin), cashBacked(piece.coins.find(c => c.coin === coin)!) ? rates.coinBreak.cash : rates.coinBreak.other));
  return { value: Math.min(own, sum.value), low: Math.min(own, sum.low), high: Math.min(own, sum.high) };
}
export interface PieceRisk { piece: Piece; usual: Range; badCase: { loss: number; /** The event, in plain words. */ event: string }; most: number }
export function pieceRisk(piece: Piece): PieceRisk {
  const month = afterFall(piece, monthFall(rates.badMonth)), coins = [...new Set(piece.coins.filter(canBreak).map(c => c.coin))].map(coin => ({ loss: breakLoss(piece, coin), event: `${coin} breaks` }));
  const rise = piece.bets?.length || piece.owed.some(isCrypto) ? [{ loss: afterFall(piece, monthRise).loss, event: 'Crypto prices rise fast' }] : [];
  const badCase = [{ loss: month.loss, event: 'A bad month for crypto' }, ...rise, ...coins].sort((a, b) => b.loss - a.loss)[0];
  return { piece, usual: usualLoss(piece), badCase, most: Math.max(0, piece.own) };
}

export interface Concentration { name: string; kind: 'issuer' | 'protocol'; coins: string[]; backing: Backing | null; /** What its coins follow, or null for a protocol. */ moves: Moves | null; /** Your own money that depends on it. Loans are taken off. */ own: number; share: number; /** Lost if all its coins break at once. Protocols have none: a hack can take everything in one. */ ifBreaks: number; overLimit: boolean }
/** Your own money by who stands behind it. In a loan with several coins it is split by their value. */
export function concentrations(all: Piece[], netValue: number): Concentration[] {
  const rows = new Map<string, Concentration>();
  const row = (kind: Concentration['kind'], name: string, backing: Backing | null, moves: Moves | null = null) => { const key = `${kind}:${name}`; if (!rows.has(key)) rows.set(key, { name, kind, coins: [], backing, moves, own: 0, share: 0, ifBreaks: 0, overLimit: false }); return rows.get(key)!; };
  for (const piece of all) {
    const own = Math.max(0, piece.own), total = piece.coins.reduce((s, c) => s + c.usd, 0);
    if (piece.protocol) { const r = row('protocol', piece.protocol, null); r.own += own; r.ifBreaks += own; }
    const breaks = new Map<Concentration, number>();
    for (const c of piece.coins) {
      if (!c.issuer && !canBreak(c)) continue;
      const r = row('issuer', c.issuer ?? c.coin, c.backing, c.moves); if (!r.coins.includes(c.coin)) r.coins.push(c.coin);
      r.own += total ? own * c.usd / total : 0;
      if (canBreak(c)) breaks.set(r, (breaks.get(r) ?? 0) + c.usd * (c.yieldOnly ? 1 : rates.coinBreak.lostPercent / 100));
    }
    for (const [r, loss] of breaks) r.ifBreaks += Math.min(own, loss);
  }
  const limit = LOSSES.limits.oneIssuerPercent / 100;
  return [...rows.values()].map(r => ({ ...r, share: netValue > 0 ? r.own / netValue : 0, overLimit: netValue > 0 && r.own / netValue > limit })).sort((a, b) => b.own - a.own);
}

/** A loan whose distance to a forced sale could not be read. Nothing may say that it is safe from one. */
export const untested = (p: Piece) => p.debt > 0 && p.healthFactor === null && !p.band && p.closesAfter === undefined && !p.bets?.length;
/** The smallest fall (or rise, with `up`) of the chosen coins that leads to a forced sale of any loan or trade, or null when none does. */
export function forcedSaleAt(all: Piece[], falls: (coin: HeldCoin) => boolean, up = false): { fall: number; piece: Piece } | null {
  const most = up ? LOSSES.largestRisePercent / 100 : 0.999;
  let nearest: { fall: number; piece: Piece } | null = null;
  for (const piece of all) {
    if (!piece.bets?.some(b => falls(b.coin)) && (piece.healthFactor === null && !piece.band || !(up ? piece.owed : piece.coins).some(falls))) continue;
    const sold = (x: number) => afterFall(piece, c => falls(c) ? up ? -x : x : 0).forcedSale;
    if (!sold(most)) continue;
    let low = 0, high = most; for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (sold(mid)) high = mid; else low = mid; }
    if (!nearest || high < nearest.fall) nearest = { fall: high, piece };
  }
  return nearest;
}

/** Loans that can be tested with their pool: the rate and its model are known. */
const tested = (piece: Piece) => (piece.loans ?? []).map(loan => ({ loan, usd: loan.coins * loan.price, full: loan.model && loan.rate !== null ? fullPool(loan.rate, loan.model) : null }));
export interface LoanRoom { piece: Piece; /** Earned less paid a year, before rewards. */ net: number | null; /** How far the loan's yearly rate can rise before it costs more than the coins earn, as a fraction. */ room: number | null;
  /** The pool's rate model is known for every coin of this loan. Without it nothing is said about a full pool. */ known: boolean;
  /** What the loan would cost a year on the day its pools fill up, and after `losses.fullPoolDays` days. */ full: { now: number; later: number } | null;
  /** Interest of those days, and of the same days at today's rate. */ week: { full: number; today: number } | null;
  /** Days until interest alone leads to a forced sale if the pools fill up today and stay full. Null = never, or not known. */ days: number | null }
const LONGEST = 3650;
/** “After 5 days”: whole days, never rounded up. */
export const daysText = (days: number) => days > 730 ? 'Over 2 years' : days < 1 ? 'Under a day' : `${Math.floor(days)} day${Math.floor(days) === 1 ? '' : 's'}`;
/** Each loan is tested with its own pool (Manifest rule 37): the pool fills up today, stays full, and nobody reacts. */
export function loanRoom(piece: Piece): LoanRoom {
  const { earns, costs, debt, owned, healthFactor } = piece, net = earns === null || costs === null || !debt || !owned ? null : earns - costs;
  const all = tested(piece), known = all.length > 0 && all.every(l => l.full), total = all.reduce((s, l) => s + l.usd, 0);
  if (!known || !total) return { piece, net, room: net === null ? null : net / debt, known: false, full: null, week: null, days: null };
  const pools = all as { loan: OwedLoan; usd: number; full: FullPool }[], sum = (f: (l: (typeof pools)[number]) => number) => pools.reduce((s, l) => s + f(l), 0);
  const span = LOSSES.fullPoolDays, at = (days: number) => sum(l => l.usd * l.full.rateAt(days)) / total, grown = (days: number) => sum(l => l.usd * Math.exp(l.full.interestTo(days))) / total;
  /** Above zero once the debt has outgrown the cushion. */
  const over = (days: number) => Math.log(grown(days)) - (piece.debtLimit ? 0 : (earns ?? 0) / owned * days / 365) - Math.log(healthFactor!);
  let days: number | null = null;
  if (healthFactor !== null && healthFactor <= 1) days = 0;
  // The amount due holds all interest until the last day already, so interest can't bring this loan closer to its limit.
  else if (!piece.term && healthFactor !== null && earns !== null && owned && over(LONGEST) > 0) { let low = 0, high = LONGEST; for (let i = 0; i < 60; i++) { const middle = (low + high) / 2; if (over(middle) > 0) high = middle; else low = middle; } days = high; }
  return { piece, net, room: net === null ? null : net / debt, known: true, full: { now: at(0), later: at(span) }, week: { full: total * (grown(span) - 1), today: sum(l => l.usd * (Math.exp((l.loan.rate ?? 0) * span / 365) - 1)) }, days };
}
/** Extra interest of a bad month for loan rates: a measured rise for 30 days, but never more than the pool can charge. */
const badRateMonth = (piece: Piece) => tested(piece).reduce((s, { loan, usd, full }) => s + usd * Math.max(0, Math.min(LOSSES.badMonthRatePoints / 100, full && loan.rate !== null ? full.highest - loan.rate : Infinity)) * 30 / 365, 0);

/** One lending pool the wallet borrows from: every loan in it pays the same rate, and raises it for the others. */
export interface PoolLoans { pool: string; coin: string; pieces: Piece[]; owed: number; /** Part of the pool that is lent out. */ use: number; /** The wallet's part of everything lent out there. */ share: number; overLimit: boolean }
export function poolLoans(all: Piece[]): PoolLoans[] {
  const rows = new Map<string, PoolLoans & { coins: number; borrowed: number }>();
  for (const piece of all) for (const { coin, coins, price, model } of piece.loans ?? []) {
    if (!model || !(model.borrowed > 0) || !(model.supplied > 0)) continue;
    const row = rows.get(model.pool) ?? { pool: model.pool, coin, pieces: [], owed: 0, use: model.borrowed / model.supplied, share: 0, overLimit: false, coins: 0, borrowed: model.borrowed };
    row.pieces.push(piece); row.owed += coins * price; row.coins += coins; rows.set(model.pool, row);
  }
  // Balances and pool totals are rounded apart, so a wallet that is alone in a pool can come out a little over 100%.
  return [...rows.values()].map(({ coins, borrowed, ...row }) => { const share = Math.min(1, coins / borrowed); return { ...row, share, overLimit: share * 100 > LOSSES.limits.onePoolLoansPercent && row.owed >= LOSSES.minimumUsd }; }).sort((a, b) => b.owed - a.owed);
}
/** The rate of a loan once this many coins more are borrowed from its pool (fewer when below zero). Null when it can't be worked out. */
export const loanAfter = (loan: OwedLoan, added: number) => !added ? loan.rate : loan.rate === null ? null : rateAfter(loan.rate, loan.model, added);

export interface Scenario { name: string; detail: string; loss: number; share: number; forcedSales: number }
/** Two days that really happened, for the coins of today: each coin moves as it did then. */
export function dayEvents(all: Piece[], days?: TradingDays): Omit<Scenario, 'share'>[] {
  if (!days || !all.some(p => p.bets?.length)) return [];
  const dated = (on: string) => new Date(on).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const row = (name: string, d: DayMoves, how: string) => {
    const by = new Map(Object.entries(d.moves).map(([coin, move]) => [followed({ coin, moves: 'other' }, true), move])), moved = (c: HeldCoin) => d.moves[c.coin] ?? by.get(followed(c, true)) ?? 0, t = totalFall(all, c => -moved(c));
    const traded = [...new Set(all.flatMap(p => p.bets ?? []).sort((a, b) => b.coin.usd - a.coin.usd).map(b => b.coin.coin))].filter(c => c in d.moves), shown = (traded.length ? traded : Object.keys(d.moves)).slice(0, 3).map(c => `${c} ${d.moves[c]! < 0 ? '−' : '+'}${Math.abs(d.moves[c]! * 100).toFixed(d.moves[c]! && Math.abs(d.moves[c]!) < 0.1 ? 1 : 0)}%`);
    const gone = d.missing.length; return { name, detail: `${how}: ${shown.join(', ')}${traded.length > 3 ? ' and others' : ''}${gone ? `. No price from that day for ${gone > 2 ? `${gone} coins` : d.missing.join(' and ')}` : ''}`, loss: t.loss, forcedSales: t.forcedSales };
  };
  return [...(days.worst ? [row(`${dated(days.worst.on)} again`, days.worst, 'The worst day of the last year for your trades')] : []), ...(days.crash && days.crash.on !== days.worst?.on ? [row(`${dated(days.crash.on)} again`, days.crash, 'A crash, at the lowest prices of that day')] : [])];
}
/** Every trade gets a mark of its own, so that it can be moved whatever its coin does elsewhere. */
const marked = (all: Piece[], mark: (b: Bet) => string | null): Piece[] => all.map(p => p.bets ? { ...p, bets: p.bets.map(b => { const coin = mark(b); return coin ? { ...b, coin: { ...b.coin, coin, moves: 'other' as const } } : b; }) } : p);
/** What can go wrong with open trades and vaults, beside a common move of prices (docs/derivatives/derivatives-specification.md, Risk, part 6). */
export function tradeEvents(all: Piece[]): Omit<Scenario, 'share'>[] {
  const out: Omit<Scenario, 'share'>[] = [], bets = all.flatMap(p => p.bets ?? []), size = bets.reduce((s, b) => s + b.coin.usd, 0), against = (x: number): Fall => c => c.coin === 'long!' ? x : c.coin === 'short!' ? -x : 0, add = (name: string, detail: string, t: { loss: number; forcedSales: number }) => out.push({ name, detail, loss: t.loss, forcedSales: t.forcedSales });
  if (bets.length) {
    const every = LOSSES.everyTradePercent, one = LOSSES.largestTradePercent, largest = [...bets].sort((a, b) => b.coin.usd - a.coin.usd)[0]!;
    if (bets.length > 1) add('Every trade goes wrong at once', `Each price moves ${every}% against you`, totalFall(marked(all, b => `${b.side}!`), against(every / 100)));
    add('Your largest trade alone goes wrong', `${largest.coin.coin} ${largest.side === 'long' ? 'falls' : 'rises'} ${one}%, all else stands still`, totalFall(marked(all, b => b === largest ? `${b.side}!` : null), against(one / 100)));
    // Only a short of a coin that is held protects anything.
    const own = new Map<string, number>(); for (const c of all.flatMap(p => p.coins)) if (isCrypto(c)) own.set(followed(c), (own.get(followed(c)) ?? 0) + c.usd);
    const held = new Set([...own].filter(([, usd]) => usd >= LOSSES.minimumUsd).map(([coin]) => coin)), hedges = (b: Bet) => b.side === 'short' && isCrypto(b.coin) && held.has(followed(b.coin, true));
    if (bets.some(hedges)) add('An exchange closes your hedge, then prices fall', `Shorts of coins you hold end at today’s price, then crypto falls ${LOSSES.lostHedgePercent}%`, totalFall(all.map(p => p.bets ? { ...p, bets: p.bets.filter(b => !hedges(b)) } : p), c => isCrypto(c) ? LOSSES.lostHedgePercent / 100 : 0));
    add('Funding turns against you', `${LOSSES.fundingMonthPercent}% of the size of every trade a month, for ${LOSSES.fundingMonths} months`, { loss: size * LOSSES.fundingMonthPercent / 100 * LOSSES.fundingMonths, forcedSales: 0 });
  }
  const vault = all.filter(p => p.vaultFall).sort((a, b) => b.own * b.vaultFall! - a.own * a.vaultFall!)[0];
  if (vault) add(`${vault.label} has its largest fall again`, `It once lost ${Math.round(vault.vaultFall! * 100)}% from its highest point`, { loss: vault.own * vault.vaultFall!, forcedSales: 0 });
  return out;
}
/** A few named events, from likely to extreme. Several issuers break together more often than chance alone suggests. */
export function scenarios(all: Piece[], netValue: number, days?: TradingDays): Scenario[] {
  const issuers = concentrations(all, netValue).filter(c => c.kind === 'issuer' && c.ifBreaks >= LOSSES.minimumUsd).sort((a, b) => b.ifBreaks - a.ifBreaks), row = (name: string, detail: string, loss: number, forcedSales = 0): Scenario => ({ name, detail, loss, forcedSales, share: netValue > 0 ? loss / netValue : 0 });
  const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`, out: Scenario[] = [];
  const falls = (m: Month) => `BTC −${m.fallPercent.BTC}%, ETH −${m.fallPercent.ETH}%, other coins −${m.fallPercent.other}%`;
  const crashed = [...new Map(all.flatMap(p => p.coins).filter(c => c.crashFall).map(c => [c.coin, `${c.coin} −${c.crashFall}%`])).values()];
  const bad = totalFall(all, monthFall(rates.badMonth)), worst = totalFall(all, monthFall(rates.worstMonth));
  out.push(row('A bad month for crypto', falls(rates.badMonth), bad.loss, bad.forcedSales), row('Crypto’s worst month in six years', [falls(rates.worstMonth), ...crashed].join(', '), worst.loss, worst.forcedSales));
  const rise = totalFall(all, monthRise);
  // Trades lose then, and so do loans in a coin that rises. A hedge can be closed by force although the wallet as a whole loses nothing.
  if (all.some(p => p.bets?.length || p.debt > 0 && p.owed.some(isCrypto)) && (rise.loss >= LOSSES.minimumUsd || rise.forcedSales > 0)) out.push(row('A month of fast rising prices', `BTC +${rates.risingMonth.risePercent.BTC}%, ETH +${rates.risingMonth.risePercent.ETH}%, other coins +${rates.risingMonth.risePercent.other}%`, rise.loss, rise.forcedSales));
  for (const x of [...dayEvents(all, days), ...tradeEvents(all)]) if (x.loss >= LOSSES.minimumUsd) out.push(row(x.name, x.detail, x.loss, x.forcedSales));
  const loans = all.filter(p => p.loans?.length), rooms = loans.map(loanRoom), untested = rooms.filter(r => !r.known).length;
  if (loans.length) out.push(row('A bad month for loan rates', `Every loan costs ${LOSSES.badMonthRatePoints} points more for 30 days, or as much as its pool can charge. The extra interest`, loans.reduce((s, p) => s + badRateMonth(p), 0)));
  if (untested < loans.length) out.push(row(`Every pool you borrow from is full for ${LOSSES.fullPoolDays} days`, `The extra interest${untested ? `. ${untested} ${untested === 1 ? 'loan is' : 'loans are'} not in it, because how ${untested === 1 ? 'its rate rises is' : 'their rates rise is'} not known` : ''}`, rooms.reduce((s, r) => s + (r.week ? Math.max(0, r.week.full - r.week.today) : 0), 0), rooms.filter(r => r.days !== null && r.days <= LOSSES.fullPoolDays).length));
  /** Issuers' coins broken together: each piece loses at most your own money in it. */
  const broken = (names: Set<string>) => all.reduce((s, p) => s + Math.min(Math.max(0, p.own), [...new Set(p.coins.filter(c => names.has(c.issuer ?? c.coin)).map(c => c.coin))].reduce((t, coin) => t + breakLoss(p, coin), 0)), 0);
  if (issuers[0]) out.push(row(`${issuers[0].name} breaks`, `${list(issuers[0].coins)} ${issuers[0].coins.length > 1 ? 'lose' : 'loses'} ${rates.coinBreak.lostPercent}%`, broken(new Set([issuers[0].name]))));
  if (issuers.length > 2) { const three = issuers.slice(0, 3).map(i => i.name); out.push(row('Your three largest break together', list(three), broken(new Set(three)))); }
  return out;
}

export interface LossSummary { netValue: number; pieces: PieceRisk[]; usual: Range; badMonth: Scenario; issuers: Concentration[]; protocols: Concentration[]; scenarios: Scenario[]; rooms: LoanRoom[]; pools: PoolLoans[]; accounts: TradingAccount[]; /** Positions without a price or a debt: nothing is said about them. */ unknown: number }
export function lossSummary(portfolio: Portfolio, netValue: number, bases?: Map<string, PendleBaseAsset>): LossSummary {
  const all = pieces(portfolio, bases), risks = all.map(pieceRisk).sort((a, b) => b.usual.value - a.usual.value), rows = concentrations(all, netValue), named = scenarios(all, netValue, portfolio.tradingDays);
  const unknown = portfolio.protocols.reduce((s, p) => s + p.positions.filter(x => x.suppliedUsd === null || x.debtUsd === null).length, 0) + (portfolio.wallets ?? []).reduce((s, w) => s + w.unpricedCount, 0);
  return { netValue, pieces: risks, usual: risks.reduce((s, r) => add(s, r.usual), none), badMonth: named[0], issuers: rows.filter(r => r.kind === 'issuer'), protocols: rows.filter(r => r.kind === 'protocol'), scenarios: named, rooms: all.filter(p => p.kind === 'loan').map(loanRoom).sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || b.piece.debt - a.piece.debt), pools: poolLoans(all), accounts: tradingAccounts(portfolio), unknown };
}
