import config from '../config/config.json' with { type: 'json' };
import { daysLeft } from './fixed-term';
import { networkNames, networkOrder } from './networks';
import { pledged } from './risk-outlook';
import type { NetworkId, Portfolio } from './types';
/**
 * "Can you get out today?" (DeFiMon Manifest rule 33: an exit is tested, not assumed). A coin can leave in two ways: its
 * issuer or vault redeems it, or somebody buys it. The server tests both for the wallet's real amount (server/exits.ts).
 */
export const EXITS = config.exits;
/** One coin the wallet would have to turn into dollars: every place it sits in on one network, added up. */
export interface ExitCoin { network: NetworkId; token: string; symbol: string; amount: number; /** `amount` counts what the vault holds for the wallet, not the vault's own shares. */ inVault: boolean; /** Value at DeFiMon's price. */ usd: number; /** Contracts that hold it for the wallet, then the wallet itself. */ holders: string[];
  /** Part of `usd` in lending pools that have no free coins left to pay it out now. */ lentOut?: number;
  /** Part of `usd` lent until a fixed day that nobody would buy today: all of it, the part that comes back only after more than a week, and the latest of these days (Unix seconds). */ fixed?: { usd: number; late: number; until: number } }
/**
 * What the vault does with a redemption today: `open` pays all of it, `part` pays `amount` coins, `wait` pays after `days`,
 * `closed` pays nothing, `unknown` could not be tested (most coins are not standard vaults).
 */
export interface Redemption { state: 'open' | 'part' | 'wait' | 'closed' | 'unknown'; amount: number | null; days?: number; /** The coin it pays in. */ paidIn?: string }
/** What selling the whole amount at once pays today, in dollars; null when no buyer was found or the check failed. */
export interface Sale { state: 'quoted' | 'none' | 'unknown' | /** It is a dollar coin already. */ 'dollars'; usd: number | null; source?: string; /** The price is within the usual cost of a sale. */ fair?: boolean; /** What one coin brings when only about $1,000 of it is sold: its market price. Read when the whole amount sells badly. */ price?: number }
export interface ExitReading {
  network: NetworkId; token: string; checkedAt: string; redemption: Redemption; sale: Sale;
  /** Where the same coin sells better, when it sells badly or not at all here. It has to be moved there first. */
  elsewhere?: { network: NetworkId; usd: number };
}

/** The coins worth testing, largest first. Loan collateral counts in full: closing the loan means selling all of it. */
export function exitCoins(portfolio: Portfolio): ExitCoin[] {
  const coins = new Map<string, ExitCoin>();
  const add = (chain: string, token: string, symbol: string, amount: number, usd: number | null, holder?: string, inVault = false, lentOut = 0, fixed?: ExitCoin['fixed']) => {
    const network = networkOf(chain); if (!network || !(amount > 0) || usd === null || !(usd > 0) || token !== 'native' && !ADDRESS.test(token)) return;
    const key = `${network}:${token.toLowerCase()}:${inVault}`, c = coins.get(key) ?? { network, token: token.toLowerCase(), symbol, amount: 0, usd: 0, holders: [], inVault };
    c.amount += amount; c.usd += usd; if (holder && ADDRESS.test(holder) && !c.holders.includes(holder.toLowerCase())) c.holders.push(holder.toLowerCase());
    if (lentOut > 0) c.lentOut = (c.lentOut ?? 0) + lentOut;
    if (fixed) c.fixed = { usd: (c.fixed?.usd ?? 0) + fixed.usd, late: (c.fixed?.late ?? 0) + fixed.late, until: Math.max(c.fixed?.until ?? 0, fixed.until) };
    coins.set(key, c);
  };
  for (const protocol of portfolio.protocols) for (const position of protocol.positions) for (const a of position.assets) {
    const usd = a.priceUsd === null ? null : a.supplied * a.priceUsd, vault = position.marketAddress, { term } = position, locked = a.poolFree === null || a.poolFree === undefined || a.priceUsd === null ? 0 : Math.max(0, a.supplied - a.poolFree) * a.priceUsd;
    // A deposit in a savings vault leaves through the vault, whatever coin the deposit is counted in.
    if (vault && position.receiptTokens?.some(r => r.toLowerCase() === vault.toLowerCase()) && a.address.toLowerCase() !== vault.toLowerCase()) add(protocol.chain ?? portfolio.chain, vault, `${position.label}`, a.supplied, usd, portfolio.address, true);
    else add(protocol.chain ?? portfolio.chain, a.address, a.symbol, a.supplied, usd, vault ?? portfolio.address, false, term ? 0 : locked, term && locked ? { usd: locked, late: daysLeft(term) > WEEK ? locked : 0, until: term.endsAt } : undefined);
  }
  for (const w of portfolio.wallets ?? []) for (const t of w.tokens) if (!t.excludedReason) add(w.chain, t.address, t.symbol, t.balance ?? 0, t.valueUsd, portfolio.address);
  return [...coins.values()].filter(c => c.usd >= EXITS.minimumUsd).sort((a, b) => b.usd - a.usd).slice(0, EXITS.mostCoins);
}
const WEEK = 7, ADDRESS = /^0x[0-9a-f]{40}$/i, networkOf = (chain: string) => networkOrder.find(n => networkNames[n] === chain);

export interface Exit extends ExitCoin {
  reading: ExitReading | null;
  /** Dollars that can be out now, and within seven days. Null = not known, which is never the same as nothing. */
  now: number | null; week: number | null;
  /** What selling everything today would cost against DeFiMon's value. */
  saleLoss: number | null;
  /** How far the market price is under DeFiMon's value, as a fraction; negative when it is above. Null = no market price was read. */
  gap: number | null;
  verdict: 'open' | 'costly' | 'move' | 'late' | 'stuck' | 'unknown';
}
/**
 * The better of the two ways out, never their sum. A redemption is counted at DeFiMon's value of the coin; a sale at what
 * it pays. What needs a wait or a move to another network is late, not lost. So is a deposit in a lending pool that is
 * fully lent out: such a pool nearly always has coins again within days. Money lent until a fixed day is late too, but it
 * counts for the week only when that day is in it.
 */
export function readExit(coin: ExitCoin, reading: ExitReading | null): Exit {
  const r = reading?.redemption, sold = reading?.sale, sale = sold?.state === 'quoted' ? sold.usd : sold?.state === 'dollars' ? coin.usd : sold?.state === 'none' ? 0 : null;
  const share = (amount: number | null) => amount === null || !coin.amount ? null : coin.usd * Math.min(1, amount / coin.amount);
  const redeemed = !r || r.state === 'unknown' ? null : r.state === 'open' ? coin.usd : r.state === 'part' ? share(r.amount) : 0;
  const best = (a: number | null, b: number | null) => a === null ? b : b === null ? a : Math.max(a, b);
  const all = best(redeemed, sale), now = all === null ? null : Math.min(all, coin.usd - (coin.lentOut ?? 0) - (coin.fixed?.usd ?? 0)), later = r?.state === 'wait' && (r.days ?? Infinity) <= WEEK ? coin.usd : null, moved = reading?.elsewhere?.usd ?? null, late = coin.fixed?.late ?? 0, soon = best(best(all, later), moved), week = soon === null ? null : Math.min(soon, coin.usd - late);
  const saleLoss = sale === null || sold?.state === 'none' ? null : Math.max(0, coin.usd - sale), limit = coin.usd * (1 - EXITS.costlyPercent / 100);
  const verdict = now !== null && now >= limit ? 'open' : moved !== null && moved >= limit ? 'move' : soon !== null && soon >= limit ? 'late'
    // Nothing is called stuck while one of the two ways could not be tested.
    : redeemed === null && sale === null || sold?.state === 'unknown' ? 'unknown' : (now ?? 0) >= coin.usd * EXITS.stuckBelowPercent / 100 ? 'costly' : 'stuck';
  const price = sold?.state === 'quoted' ? sold.price ?? (sold.fair && sold.usd !== null ? sold.usd / coin.amount : null) : null, gap = sold?.state === 'dollars' ? 0 : price === null || !coin.usd ? null : 1 - price * coin.amount / coin.usd;
  return { ...coin, reading, now, week, saleLoss, gap, verdict };
}
/** What a sale of all collateral of one loan would bring today, with the price drop of that sale, against what is owed. */
export interface LoanSale { id: string; network: NetworkId; protocol: string; label: string; owed: number; /** Null when one of its coins could not be tested. */ brings: number | null }
/** A part of the coin's value that its better way out pays today: its buyers, here or on another network, or its issuer. Null = not known. */
function paidPart(e: Exit): number | null {
  const sale = e.reading?.sale, r = e.reading?.redemption, ways = [e.saleLoss === null ? sale?.state === 'none' ? 0 : null : e.usd - e.saleLoss, e.reading?.elsewhere?.usd ?? null, r?.state === 'open' ? e.usd : r?.state === 'part' && r.amount !== null ? e.usd * Math.min(1, r.amount / e.amount) : null].filter(n => n !== null);
  return ways.length ? Math.min(1, Math.max(...ways) / e.usd) : null;
}
/**
 * A lender's price is no buyer (Manifest rules 51 and 92). Each loan gets its part of the sale of all the wallet's coins of
 * that kind, because they would have to be sold together. The loans that miss the most come first.
 */
export function loanSales(portfolio: Portfolio, exits: Exit[]): LoanSale[] {
  const part = new Map(exits.filter(e => !e.inVault).map(e => [`${e.network}:${e.token}`, paidPart(e)]));
  return portfolio.protocols.flatMap(protocol => protocol.positions.flatMap((p): LoanSale[] => {
    const network = networkOf(protocol.chain ?? portfolio.chain); if (!network || !(p.debtUsd && p.debtUsd >= EXITS.minimumUsd)) return [];
    const brings = p.assets.reduce<number | null>((sum, a) => {
      const coins = pledged(a); if (!(coins > 0) || sum === null) return sum;
      const share = part.get(`${network}:${a.address.toLowerCase()}`); return a.priceUsd === null || share === undefined || share === null ? null : sum + coins * a.priceUsd * share;
    }, 0);
    return [{ id: `${network}:${protocol.id}:${p.id}`, network, protocol: protocol.name, label: p.label, owed: p.debtUsd, brings }];
  })).sort((a, b) => (b.brings === null ? -1 : b.owed - b.brings) - (a.brings === null ? -1 : a.owed - a.brings));
}
export interface ExitSummary { value: number; now: number; week: number; unknown: number; exits: Exit[] }
export function exitSummary(exits: Exit[]): ExitSummary {
  const sum = (f: (e: Exit) => number) => exits.reduce((s, e) => s + f(e), 0);
  return { exits, value: sum(e => e.usd), now: sum(e => e.now ?? 0), week: sum(e => e.week ?? 0), unknown: sum(e => e.verdict === 'unknown' ? e.usd : 0) };
}
