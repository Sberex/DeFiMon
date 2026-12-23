import config from '../config/config.json' with { type: 'json' };
import rates from '../config/risk-rates.json' with { type: 'json' };
import tokens from '../config/token-matches.json' with { type: 'json' };
import { liquidationDistance, tradingUsdc, type HyperliquidResult } from './hyperliquid';
import { networkNames } from './networks';
import type { PendleBaseAsset } from './pendle-safety';
import type { Asset, ChainName, Portfolio, Position } from './types';
/**
 * "What could you lose?" (DeFiMon Manifest, section Risk). Three numbers for every position: what this kind of risk costs in
 * an average year, a bad case, and where the loss stops. They stand beside the risk label and never enter the statement.
 * The chances are measured averages for a type of coin (config/risk-rates.json), never a forecast for one coin.
 */
export const RISK_RATES = rates, LOSSES = config.manifest.losses;

/** What moves a coin's price: `stable` coins follow a currency, everything else follows BTC, ETH or the rest of crypto. */
export type Moves = 'stable' | 'BTC' | 'ETH' | 'other' | 'commodity';
export type Backing = 'cash' | 'treasuries' | 'fund' | 'credit' | 'crypto-loans' | 'hedged-trades' | 'defi' | 'reserve' | 'commodity' | 'algorithmic';
export interface CoinFacts { /** The coin that carries the risk: a Pendle part counts as the coin it is made of. */ coin: string; issuer: string | null; backing: Backing | null; moves: Moves; /** How far a stable coin fell in crypto’s worst month, in percent, when it did (measured, from the token list). */ crashFall?: number }
interface TokenGroup { _category?: string; _peg?: string; _issuer?: string; _backing?: string; _crashFallPercent?: number }
const groups = tokens as unknown as Record<string, TokenGroup & Record<string, unknown>>;
const byContract = new Map<string, CoinFacts>(), bySymbol = new Map<string, CoinFacts>();
for (const [name, group] of Object.entries(groups)) {
  const symbol = name.split('#')[0], stable = group._category === 'Stablecoin' || group._category === 'Savings stablecoin';
  const facts: CoinFacts = { coin: symbol, issuer: group._issuer ?? null, backing: (group._backing ?? null) as Backing | null, moves: stable ? 'stable' : group._backing === 'commodity' ? 'commodity' : group._peg?.endsWith('BTC') ? 'BTC' : group._peg?.endsWith('ETH') ? 'ETH' : 'other', ...(group._crashFallPercent ? { crashFall: group._crashFallPercent } : {}) };
  // Two groups can share a ticker. A name alone then says nothing, so it is only used when it is the plain one.
  if (!name.includes('#')) { bySymbol.set(symbol, facts); if (!bySymbol.has(symbol.toLowerCase())) bySymbol.set(symbol.toLowerCase(), facts); }
  for (const [network, chain] of Object.entries(networkNames)) { const address = group[network]; if (typeof address === 'string') byContract.set(`${chain}:${address.toLowerCase()}`, facts); }
}
const ETH_NETWORKS = new Set<ChainName>(['Ethereum', 'Arbitrum', 'Base', 'Robinhood Chain']);
/** A network's own coin: `native` in a wallet, and the address that lenders such as Fluid use for it. */
const isNative = (address: string) => address === 'native' || address.toLowerCase() === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
/** "PT-sUSDx-25MAR2027", "YT USD3 (USDC)" and the like: the coin inside. */
const pendlePart = (symbol: string) => /^(PT|YT)[- ](.+?)(?:[- ]\d{1,2}[A-Z]{3}\d{4})?(?:\s*\(.*\))?$/.exec(symbol);
export function coinFacts(chain: ChainName, address: string, symbol: string, bases?: Map<string, PendleBaseAsset>): CoinFacts {
  if (isNative(address)) return { coin: symbol, issuer: chain === 'Arc' ? 'Circle' : null, backing: chain === 'Arc' ? 'cash' : null, moves: chain === 'Arc' ? 'stable' : ETH_NETWORKS.has(chain) ? 'ETH' : 'other' };
  const part = pendlePart(symbol), name = part ? bases?.get(`${chain}:${address.toLowerCase()}`)?.symbol ?? part[2] : symbol;
  const found = part ? bySymbol.get(name) ?? bySymbol.get(name.toLowerCase()) : byContract.get(`${chain}:${address.toLowerCase()}`);
  // The coin keeps the spelling people see in the position.
  return found ? { ...found, coin: found.coin.toLowerCase() === name.toLowerCase() ? name : found.coin } : { coin: name, issuer: null, backing: null, moves: 'other' };
}

/** What a coin is meant to be worth the same as (a currency, BTC or ETH), or null. Pendle parts have a price of their own. */
export function peggedTo(chain: ChainName, address: string): string | null {
  const c = isNative(address) ? coinFacts(chain, 'native', '') : byContract.get(`${chain}:${address.toLowerCase()}`); if (!c || pendlePart(c.coin)) return null;
  return c.moves === 'BTC' || c.moves === 'ETH' ? c.moves : c.moves === 'stable' ? /EUR|GBP|CHF|JPY|BRL|SGD|AUD|CAD|MXN|TRY|ZAR|COP|KRW|IDR|CNH|XAU/i.exec(c.coin)?.[0].toUpperCase() ?? 'USD' : null;
}

export interface HeldCoin extends CoinFacts { symbol: string; usd: number; /** Share of its value a lender counts, when it backs a loan. */ limit: number; /** Bought yield ends at zero, so a broken coin takes all of it. */ yieldOnly?: boolean }
export type PieceKind = 'loan' | 'deposit' | 'wallet' | 'pool' | 'option' | 'trading';
/** `usd` of the coin is the size of the position; `room` is the move against it that closes it by force, or null when none is given. */
export interface Bet { coin: HeldCoin; side: 'long' | 'short'; room: number | null }
/** One position, or one coin in the wallet itself. */
export interface Piece {
  id: string; chain: ChainName | 'Hyperliquid'; protocol: string | null; label: string; kind: PieceKind;
  /** Open trading positions. They are not coins or loans: only the change of their price is won or lost. */ bets?: Bet[]; /** The smallest price move that closes one of them by force. */ closesAfter?: number;
  /** Contracts that have to be sold or redeemed to leave, in the order of `coins`; one for a vault deposit or a pool share. */ tokens: string[];
  coins: HeldCoin[]; owed: HeldCoin[]; owned: number; debt: number; own: number;
  healthFactor: number | null; /** Both sides follow the same thing (two dollar coins, two forms of ETH), so tighter bands apply. */ pegged?: boolean; /** Lost in a forced sale, as a share of the debt that is closed. */ saleCost: number;
  /** Put sold: what the buyer may still demand if the coin falls. */ put?: { coin: CoinFacts; quantity: number; strike: number; price: number };
  /** Interest a year at today's rates, before rewards. Null when a rate is not known. */ earns: number | null; costs: number | null;
}
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const apr = (a: Asset): number | null => {
  const lending = a.supplyRate?.apr ?? null, growth = a.intrinsicSupplyRate?.apr ?? null;
  return lending === null && growth === null ? null : (lending ?? 0) + (growth ?? 0);
};
/** Morpho sells the whole loan at a set discount; elsewhere the cost is an estimate from the settings. */
function saleCost(protocol: string, position: Position): number {
  const lltv = position.assets.find(a => a.supplied > 0 && a.liquidationThreshold)?.liquidationThreshold;
  return position.morphoMarket && lltv ? Math.min(1.15, 1 / (0.3 * lltv + 0.7)) - 1 : LOSSES.forcedSalePercent / 100;
}
/** Trading positions, coins, vaults, loans and staked HYPE on Hyperliquid. Open positions change the USDC balance, so their size is neither owned nor owed. */
function hyperliquidPieces(result: HyperliquidResult | undefined): Piece[] {
  const out: Piece[] = [], rate = result?.usdcUsd; if (!result || !rate) return out;
  const facts = (symbol: string, evm: string | null): CoinFacts => ({ ...((evm ? byContract.get(`HyperEVM:${evm}`) : undefined) ?? (symbol === 'USDC' ? bySymbol.get('USDC') : undefined) ?? { issuer: null, backing: null, moves: 'other' as const }), coin: symbol });
  const coin = (symbol: string, evm: string | null, usdc: number, limit = 0): HeldCoin => ({ ...facts(symbol, evm), symbol, usd: usdc * rate, limit }), sum = (list: HeldCoin[]) => list.reduce((s, c) => s + c.usd, 0);
  const plain = { chain: 'Hyperliquid' as const, protocol: 'Hyperliquid', tokens: [], saleCost: LOSSES.forcedSalePercent / 100, earns: null, costs: null };
  for (const a of result.accounts) {
    const id = `Hyperliquid:${a.address}`, of = a.name ? ` (${a.name})` : '', own = tradingUsdc(a) * rate;
    const coins = a.balances.filter(b => (b.valueUsdc ?? 0) > 0).map(b => coin(b.symbol, b.evmAddress, b.valueUsdc!)), owed = a.balances.filter(b => (b.valueUsdc ?? 0) < 0).map(b => coin(b.symbol, b.evmAddress, -b.valueUsdc!)), bets: Bet[] = [];
    if (a.perpUsdc > 0) coins.push(coin('USDC', null, a.perpUsdc));
    for (const p of a.perps) {
      bets.push({ coin: { coin: p.coin, issuer: null, backing: null, moves: p.kind === 'other' ? 'commodity' : p.coin === 'BTC' || p.coin === 'ETH' ? p.coin : 'other', symbol: p.coin, usd: p.valueUsdc * rate, limit: 0 }, side: p.side, room: liquidationDistance(p) });
    }
    const rooms = bets.flatMap(b => b.room ?? []);
    if (own > 0) out.push({ ...plain, id: `${id}:trading`, label: `${a.perps.length ? 'Trading account' : 'Coins'}${of}`, kind: a.perps.length ? 'trading' : owed.length ? 'loan' : 'deposit', coins, owed, owned: own + sum(owed), debt: sum(owed), own, healthFactor: null, ...(bets.length ? { bets } : {}), ...(rooms.length ? { closesAfter: Math.min(...rooms) } : {}) });
    for (const v of a.vaults) out.push({ ...plain, id: `${id}:${v.address}`, label: v.name ?? 'Vault', kind: 'deposit', coins: [coin('USDC', null, v.equityUsdc)], owed: [], owned: v.equityUsdc * rate, debt: 0, own: v.equityUsdc * rate, healthFactor: null });
    if (a.staked?.valueUsdc) out.push({ ...plain, id: `${id}:staked`, label: `Staked HYPE${of}`, kind: 'deposit', coins: [coin('HYPE', null, a.staked.valueUsdc)], owed: [], owned: a.staked.valueUsdc * rate, debt: 0, own: a.staked.valueUsdc * rate, healthFactor: null });
    if (a.mode !== 'portfolio-margin' && a.loans.some(l => l.suppliedUsdc)) {
      const lent = a.loans.filter(l => l.suppliedUsdc).map(l => coin(l.symbol, l.evmAddress, l.suppliedUsdc!, l.ltv ?? 0)), borrowed = a.loans.filter(l => l.borrowedUsdc).map(l => coin(l.symbol, l.evmAddress, l.borrowedUsdc!));
      out.push({ ...plain, id: `${id}:lending`, label: `Lending${of}`, kind: borrowed.length ? 'loan' : 'deposit', coins: lent, owed: borrowed, owned: sum(lent), debt: sum(borrowed), own: sum(lent) - sum(borrowed), healthFactor: borrowed.length ? a.loanHealthFactor : null });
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
    // A deposit in a savings vault carries the vault's risk, whatever coin the deposit is counted in.
    const receipts = position.debtUsd > 0 || priced.length !== 1 ? [] : [...new Set((position.receiptTokens ?? []).map(r => byContract.get(`${chain}:${r.toLowerCase()}`)).filter(f => f !== undefined))];
    const coins = priced.filter(a => a.supplied > 0).map(a => ({ ...held(chain, a.address, a.symbol, a.supplied * a.priceUsd!, a.collateral ? a.liquidationThreshold ?? 0 : 0), ...(receipts.length === 1 ? receipts[0] : {}) })), owed = priced.filter(a => a.borrowed > 0).map(a => held(chain, a.address, a.symbol, a.borrowed * a.priceUsd!));
    const market = position.marketAddress, vault = market && position.receiptTokens?.some(r => r.toLowerCase() === market.toLowerCase()) ? market : null;
    const yearly = (list: Asset[], amount: (a: Asset) => number, rate: (a: Asset) => number | null) => list.reduce<number | null>((s, a) => { const r = rate(a); return s === null || r === null ? null : s + amount(a) * a.priceUsd! * r; }, 0);
    out.push({
      id: `${chain}:${position.id}`, chain, protocol: protocol.name, label: position.label, kind: position.debtUsd > 0 ? 'loan' : 'deposit', tokens: vault ? [vault.toLowerCase()] : priced.filter(a => a.supplied > 0).map(a => a.address.toLowerCase()), coins, owed, owned: position.suppliedUsd, debt: position.debtUsd, own: position.suppliedUsd - position.debtUsd,
      healthFactor: position.debtUsd > 0 ? position.healthFactor : null, ...(position.riskBands === 'pegged' ? { pegged: true } : {}), saleCost: saleCost(protocol.id, position),
      earns: yearly(priced.filter(a => a.supplied > 0), a => a.supplied, apr), costs: yearly(priced.filter(a => a.borrowed > 0), a => a.borrowed, a => a.borrowRate?.apr ?? null),
    });
  }
  const plain = { owed: [], debt: 0, healthFactor: null, saleCost: 0, earns: null, costs: null };
  for (const wallet of portfolio.wallets ?? []) for (const t of wallet.tokens) {
    if (t.excludedReason || !finite(t.valueUsd) || !(t.valueUsd > 0)) continue;
    const lp = t.pendleLp?.assets.filter(a => finite(a.valueUsd) && a.valueUsd > 0) ?? [], parts = lp.reduce((s, a) => s + a.valueUsd!, 0);
    const coins = parts > 0 ? lp.map(a => held(wallet.chain, a.address, a.symbol, a.valueUsd! / parts * t.valueUsd!)) : [held(wallet.chain, t.address, t.symbol, t.valueUsd)];
    out.push({ ...plain, id: `${wallet.chain}:${t.address}`, chain: wallet.chain, protocol: t.pendleLp || t.pendle ? 'Pendle' : null, label: t.symbol, kind: t.pendleLp ? 'pool' : t.pendle ? 'deposit' : 'wallet', tokens: [t.address.toLowerCase()], coins, owned: t.valueUsd, own: t.valueUsd });
  }
  for (const r of portfolio.uniswap ?? []) for (const p of r.positions) if (finite(p.netValueUsd) && p.netValueUsd > 0) out.push({ ...plain, id: `${r.chain}:${p.id}`, chain: r.chain, protocol: 'Uniswap', label: p.tokens.map(t => t.symbol).join(' / '), kind: 'pool', tokens: p.tokens.map(t => t.address.toLowerCase()), coins: p.tokens.filter(t => finite(t.valueUsd)).map(t => held(r.chain, t.address, t.symbol, t.valueUsd! + (t.feesUsd ?? 0))), owned: p.netValueUsd, own: p.netValueUsd });
  out.push(...hyperliquidPieces(portfolio.hyperliquid));
  const seen = new Set<string>();
  for (const r of portfolio.rysk ?? []) for (const p of r.positions) {
    if (p.state === 'settled' || seen.has(p.id) || !finite(p.netUsd) || !(p.netUsd > 0)) continue; seen.add(p.id);
    const facts = coinFacts(r.chain, p.underlying.address, p.underlying.symbol);
    out.push({ ...plain, id: `${r.chain}:${p.id}`, chain: r.chain, protocol: 'Rysk', label: `${p.underlying.symbol} ${p.put ? 'put' : 'call'} sold`, kind: 'option', tokens: [p.collateral.address.toLowerCase()], coins: [held(r.chain, p.collateral.address, p.collateral.symbol, p.netUsd)], owned: p.netUsd, own: p.netUsd,
      ...(p.put && finite(p.strikeUsd) && finite(p.underlying.priceUsd) ? { put: { coin: facts, quantity: p.quantity, strike: p.strikeUsd, price: p.underlying.priceUsd } } : {}) });
  }
  return out;
}

export interface FallResult { /** Lost to prices, then on top of it to forced sales; together never more than your own money. */ prices: number; sales: number; loss: number; forcedSale: boolean; healthFactor: number | null }
/** 0.1 = the coin falls 10%. `owed` tells a coin that is owed from one that is held. */
export type Fall = (coin: HeldCoin, owed: boolean) => number;
/** What a piece loses when each coin falls by `fall(coin)`, if the lender's price falls with it and nobody reacts. */
export function afterFall(piece: Piece, fall: Fall): FallResult {
  const cut = (list: HeldCoin[], owed: boolean) => list.reduce((s, c) => s + c.usd * fall(c, owed), 0);
  const covered = (f: Fall) => piece.coins.reduce((s, c) => s + c.usd * c.limit * (1 - f(c, false)), 0);
  const owedAfter = piece.debt - cut(piece.owed, true), before = covered(() => 0);
  const healthFactor = piece.healthFactor === null || !piece.debt || !before ? piece.healthFactor : piece.healthFactor * covered(fall) / before / (owedAfter / piece.debt);
  const option = piece.put ? Math.max(0, piece.put.strike - piece.put.price * (1 - fall({ ...piece.coins[0], ...piece.put.coin }, false))) - Math.max(0, piece.put.strike - piece.put.price) : 0;
  const bets = (piece.bets ?? []).reduce((s, b) => s + (b.side === 'long' ? 1 : -1) * b.coin.usd * fall(b.coin, false), 0), closed = (piece.bets ?? []).some(b => b.side === 'long' && b.room !== null && fall(b.coin, false) > 0 && fall(b.coin, false) >= b.room);
  const own = Math.max(0, piece.own), prices = Math.min(own, Math.max(0, cut(piece.coins, false) - cut(piece.owed, true) + option * (piece.put?.quantity ?? 0) + bets));
  const called = healthFactor !== null && healthFactor < 1 && piece.debt > 0, forcedSale = called || closed, sales = called ? Math.min(own - prices, owedAfter * piece.saleCost) : 0;
  return { prices, sales, loss: prices + sales, forcedSale, healthFactor };
}
export const totalFall = (all: Piece[], fall: Fall) => all.reduce((t, p) => { const r = afterFall(p, fall); return { prices: t.prices + r.prices, sales: t.sales + r.sales, loss: t.loss + r.loss, forcedSales: t.forcedSales + (r.forcedSale ? 1 : 0) }; }, { prices: 0, sales: 0, loss: 0, forcedSales: 0 });
type Month = { fallPercent: { BTC: number; ETH: number; other: number } };
export const monthFall = (month: Month): Fall => (c, owed) => c.moves === 'stable' ? month === rates.worstMonth && !owed ? (c.crashFall ?? 0) / 100 : 0 : c.moves === 'commodity' ? 0 : month.fallPercent[c.moves] / 100;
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
  const badCase = [{ loss: month.loss, event: 'A bad month for crypto' }, ...coins].sort((a, b) => b.loss - a.loss)[0];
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

/** The smallest fall of the chosen coins that leads to a forced sale of any loan, or null when none does. */
export function forcedSaleAt(all: Piece[], falls: (coin: HeldCoin) => boolean): { fall: number; piece: Piece } | null {
  let nearest: { fall: number; piece: Piece } | null = null;
  for (const piece of all) {
    if (!piece.bets?.some(b => b.side === 'long' && falls(b.coin)) && (piece.healthFactor === null || !piece.coins.some(falls))) continue;
    const sold = (x: number) => afterFall(piece, c => falls(c) ? x : 0).forcedSale;
    if (!sold(0.999)) continue;
    let low = 0, high = 0.999; for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (sold(mid)) high = mid; else low = mid; }
    if (!nearest || high < nearest.fall) nearest = { fall: high, piece };
  }
  return nearest;
}

export interface LoanRoom { piece: Piece; /** Earned less paid a year, before rewards. */ net: number | null; /** How far the loan's yearly rate can rise before it costs more than the coins earn, as a fraction. */ room: number | null; /** Days until interest alone leads to a forced sale if the rate jumps now. Null = never, or not known. */ days: number | null }
export function loanRoom(piece: Piece, jump = LOSSES.rateJumpPoints / 100): LoanRoom {
  const { earns, costs, debt, owned, healthFactor } = piece;
  if (earns === null || costs === null || !debt || !owned) return { piece, net: null, room: null, days: null };
  const net = earns - costs, drift = costs / debt + jump - earns / owned;
  return { piece, net, room: net / debt, days: healthFactor === null || drift <= 0 ? null : healthFactor <= 1 ? 0 : Math.log(healthFactor) / drift * 365 };
}

export interface Scenario { name: string; detail: string; loss: number; share: number; forcedSales: number }
/** A few named events, from likely to extreme. Several issuers break together more often than chance alone suggests. */
export function scenarios(all: Piece[], netValue: number): Scenario[] {
  const issuers = concentrations(all, netValue).filter(c => c.kind === 'issuer' && c.ifBreaks >= LOSSES.minimumUsd).sort((a, b) => b.ifBreaks - a.ifBreaks), row = (name: string, detail: string, loss: number, forcedSales = 0): Scenario => ({ name, detail, loss, forcedSales, share: netValue > 0 ? loss / netValue : 0 });
  const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`, out: Scenario[] = [];
  const falls = (m: Month) => `BTC −${m.fallPercent.BTC}%, ETH −${m.fallPercent.ETH}%, other coins −${m.fallPercent.other}%`;
  const crashed = [...new Map(all.flatMap(p => p.coins).filter(c => c.crashFall).map(c => [c.coin, `${c.coin} −${c.crashFall}%`])).values()];
  const bad = totalFall(all, monthFall(rates.badMonth)), worst = totalFall(all, monthFall(rates.worstMonth));
  out.push(row('A bad month for crypto', falls(rates.badMonth), bad.loss, bad.forcedSales), row('Crypto’s worst month in six years', [falls(rates.worstMonth), ...crashed].join(', '), worst.loss, worst.forcedSales));
  const debt = all.reduce((s, p) => s + p.debt, 0);
  if (debt > 0) out.push(row(`All loan rates ${LOSSES.rateJumpPoints} points higher for 30 days`, 'The extra interest', debt * LOSSES.rateJumpPoints / 100 * 30 / 365));
  /** Issuers' coins broken together: each piece loses at most your own money in it. */
  const broken = (names: Set<string>) => all.reduce((s, p) => s + Math.min(Math.max(0, p.own), [...new Set(p.coins.filter(c => names.has(c.issuer ?? c.coin)).map(c => c.coin))].reduce((t, coin) => t + breakLoss(p, coin), 0)), 0);
  if (issuers[0]) out.push(row(`${issuers[0].name} breaks`, `${list(issuers[0].coins)} ${issuers[0].coins.length > 1 ? 'lose' : 'loses'} ${rates.coinBreak.lostPercent}%`, broken(new Set([issuers[0].name]))));
  if (issuers.length > 2) { const three = issuers.slice(0, 3).map(i => i.name); out.push(row('Your three largest break together', list(three), broken(new Set(three)))); }
  return out;
}

export interface LossSummary { netValue: number; pieces: PieceRisk[]; usual: Range; badMonth: Scenario; issuers: Concentration[]; protocols: Concentration[]; scenarios: Scenario[]; rooms: LoanRoom[]; /** Positions without a price or a debt: nothing is said about them. */ unknown: number }
export function lossSummary(portfolio: Portfolio, netValue: number, bases?: Map<string, PendleBaseAsset>): LossSummary {
  const all = pieces(portfolio, bases), risks = all.map(pieceRisk).sort((a, b) => b.usual.value - a.usual.value), rows = concentrations(all, netValue), named = scenarios(all, netValue);
  const unknown = portfolio.protocols.reduce((s, p) => s + p.positions.filter(x => x.suppliedUsd === null || x.debtUsd === null).length, 0) + (portfolio.wallets ?? []).reduce((s, w) => s + w.unpricedCount, 0);
  return { netValue, pieces: risks, usual: risks.reduce((s, r) => add(s, r.usual), none), badMonth: named[0], issuers: rows.filter(r => r.kind === 'issuer'), protocols: rows.filter(r => r.kind === 'protocol'), scenarios: named, rooms: all.filter(p => p.kind === 'loan').map(p => loanRoom(p)).sort((a, b) => (a.room ?? Infinity) - (b.room ?? Infinity)), unknown };
}
