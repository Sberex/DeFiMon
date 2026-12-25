/**
 * A wallet on Hyperliquid's own exchange (HyperCore): perps, coins, vaults, staking and lending. HyperEVM contracts are
 * read as a normal network and are not in here. Hyperliquid counts everything in USDC, so amounts are in USDC and turn
 * into dollars with one verified USDC price.
 */
import { roomOf, roomRisk, type Room } from './exchanges';
import type { Risk } from './types';
/** How the account keeps its money: one shared balance, or separate trading and coin balances. */
export type HyperliquidMode = 'separate' | 'unified' | 'portfolio-margin';
export type HyperliquidMarketKind = 'crypto' | 'other';
export interface HyperliquidPerp {
  coin: string; /** Null: Hyperliquid's own markets. Otherwise the builder market it trades on. */ dex: string | null; kind: HyperliquidMarketKind;
  side: 'long' | 'short'; size: number; entryPrice: number | null; markPrice: number; liquidationPrice: number | null;
  valueUsdc: number; unrealizedPnlUsdc: number; marginUsdc: number; leverage: number; isolated: boolean; /** The least money this trade needs behind it. Hyperliquid gives it for all trades together; it is shared out by size and highest leverage. */ needsUsdc: number; /** Its place in the account's `pools`. Null for an isolated trade. */ pool: number | null;
  /** Received since the position was opened; negative when paid. */ fundingUsdc: number;
  /** Current funding for this side for a year, as a fraction; positive when the wallet receives it. Null when not read. */ fundingApr: number | null;
}
/** `valueUsdc` is null for a coin without a price. A negative amount is a loan of a portfolio-margin account. */
export interface HyperliquidBalance { symbol: string; /** Its contract on HyperEVM, when it has one. */ evmAddress: string | null; amount: number; valueUsdc: number | null; outcome?: boolean }
export interface HyperliquidLoan { symbol: string; evmAddress: string | null; supplied: number; borrowed: number; suppliedUsdc: number | null; borrowedUsdc: number | null; supplyApr: number | null; borrowApr: number | null; /** Share of its value Hyperliquid lends against. */ ltv: number | null }
export interface HyperliquidVault {
  address: string; /** Null when its details could not be read. */ name: string | null;
  /** What a withdrawal would pay: after the leader's part of the profit. Before it when `leaderPartUsdc` is null. */ equityUsdc: number;
  /** The leader's part of the profit that is not paid yet. Hyperliquid's own figure still holds it. Null when it could not be read. */ leaderPartUsdc: number | null;
  /** Paid in for the shares that are still there. */ paidUsdc: number | null;
  /** What the vault itself made in the last 30 days (`days` when it is younger), with its largest fall then and ever, as fractions. */ month: { days: number; result: number; fall: number; largestFall: number } | null;
  /** After the leader's part. */ allTimePnlUsdc: number | null; since: number | null; /** Milliseconds; null when it can be withdrawn. */ lockedUntil: number | null; vaultUsdc: number | null; /** What the whole vault can pay out now. */ payableUsdc: number | null; leaderFee: number | null; leads: boolean; closed: boolean;
}
export interface HyperliquidStake {
  amount: number; leaving: number; valueUsdc: number | null; /** When the last leaving coins are free, in milliseconds. */ freeOn: number | null; /** Coins with a validator that is suspended and pays nothing. Null when not read. */ suspended: number | null;
  /** The last 30 days: rewards in HYPE and at the price of their day, the yearly rate they come to, and what the price of HYPE did. Null when not read. */ month: { rewards: number; rewardsUsdc: number | null; rate: number | null; priceUsdc: number | null } | null;
}
export interface HyperliquidAccount {
  address: string; /** Null for the wallet itself, the given name for a sub-account. */ name: string | null; mode: HyperliquidMode;
  /** Equity in the separate trading accounts. Zero when the coin balances hold it already. */ perpUsdc: number;
  perps: HyperliquidPerp[]; balances: HyperliquidBalance[]; loans: HyperliquidLoan[]; loanHealthFactor: number | null;
  vaults: HyperliquidVault[]; staked: HyperliquidStake | null;
  /** Money that stands behind all cross trades of one kind, and the least it must be. */ pools: { equityUsdc: number; needsUsdc: number; /** The balances themselves are the margin, so their prices count too. */ balances: boolean }[];
  /** Hyperliquid may start closing cross positions when `ratio` reaches `limit`. */ margin: { ratio: number; limit: number } | null;
  netUsdc: number; unpriced: number; /** Hyperliquid's own total for the account, read to check ours. Null when it was not given. */ officialUsdc: number | null;
}
export interface HyperliquidResult { status: 'ok' | 'partial' | 'error'; updatedAt: string; warnings: string[]; usdcUsd: number | null; accounts: HyperliquidAccount[] }

const sum = <T,>(all: T[], f: (x: T) => number) => all.reduce((s, x) => s + f(x), 0);
export const vaultsUsdc = (a: HyperliquidAccount) => sum(a.vaults, v => v.equityUsdc);
/** What is still in Hyperliquid's own figures and not in ours. */
export const leaderPartsUsdc = (a: HyperliquidAccount) => sum(a.vaults, v => v.leaderPartUsdc ?? 0);
export const balancesUsdc = (a: HyperliquidAccount) => sum(a.balances, b => b.valueUsdc ?? 0);
/** A portfolio-margin account shows its loans inside its balances, so they are never added a second time. */
export const loansUsdc = (a: HyperliquidAccount) => a.mode === 'portfolio-margin' ? 0 : sum(a.loans, l => (l.suppliedUsdc ?? 0) - (l.borrowedUsdc ?? 0));
export const tradingUsdc = (a: HyperliquidAccount) => a.perpUsdc + balancesUsdc(a);
/** Each value once: trading equity and coins, lending, vaults, staking. Open profit is inside the equity already. */
export const accountUsdc = (a: Omit<HyperliquidAccount, 'netUsdc' | 'officialUsdc' | 'unpriced'>) => tradingUsdc(a as HyperliquidAccount) + loansUsdc(a as HyperliquidAccount) + vaultsUsdc(a as HyperliquidAccount) + (a.staked?.valueUsdc ?? 0);
/** How far the price can move against a position before Hyperliquid closes it, as a fraction. Null when no price is given. */
export const liquidationDistance = (p: HyperliquidPerp) => p.liquidationPrice === null || !(p.markPrice > 0) ? null : Math.max(0, (p.side === 'long' ? p.markPrice - p.liquidationPrice : p.liquidationPrice - p.markPrice) / p.markPrice);

/** Every margin account of its own, and the nearest forced close of any trade, for a move of all prices together. */
export function hyperliquidRooms(a: HyperliquidAccount): { pools: Room[]; falls: number | null; rises: number | null; nearest: number | null; /** The same, with the price of every trade moving against it at once. */ allWrong: number | null; label: Risk } {
  const nearestOf = (list: (number | null)[]) => list.reduce<number | null>((m, x) => x === null ? m : m === null ? x : Math.min(m, x), null), moving = a.balances.filter(b => b.symbol !== 'USDC' && b.valueUsdc !== null).reduce((s, b) => s + b.valueUsdc!, 0);
  const pools = a.pools.map((p, i) => { const own = a.perps.filter(x => x.pool === i); return roomOf({ equity: p.equityUsdc, maintenance: p.needsUsdc, net: sum(own, x => x.side === 'long' ? x.valueUsdc : -x.valueUsdc) + (p.balances ? moving : 0), gross: sum(own, x => x.valueUsdc) }); });
  const alone = (side: 'long' | 'short') => a.perps.filter(p => p.pool === null && p.side === side).map(liquidationDistance), falls = nearestOf([...pools.map(p => p.falls), ...alone('long')]), rises = nearestOf([...pools.map(p => p.rises), ...alone('short')]), nearest = nearestOf([falls, rises]), allWrong = nearestOf([...pools.map(p => p.allWrong), ...alone('long'), ...alone('short')]);
  // Without a common move that closes anything the account is far from it; a trade whose distance is missing is not known.
  return { pools, falls, rises, nearest, allWrong, label: !a.perps.length ? 'no-debt' : nearest !== null ? roomRisk(nearest) : a.perps.some(p => p.pool === null && p.liquidationPrice === null) ? 'unknown' : 'lower' };
}

export function hyperliquidTotals(result?: HyperliquidResult | null) {
  const accounts = result?.accounts ?? [], price = result?.usdcUsd ?? null, net = sum(accounts, a => a.netUsdc), usd = (n: number) => price === null ? null : n * price;
  return {
    open: accounts.length > 0,
    /** Something could not be read or valued. */
    partial: !!result && (result.status !== 'ok' || accounts.length > 0 && price === null || accounts.some(a => a.unpriced > 0)),
    hasKnown: !!result && result.status !== 'error' && (price !== null || !accounts.length),
    valueUsd: usd(net) ?? 0,
    vaultsUsd: usd(sum(accounts, vaultsUsdc)), tradingUsd: usd(sum(accounts, tradingUsdc)), loansUsd: usd(sum(accounts, loansUsdc)), stakedUsd: usd(sum(accounts, a => a.staked?.valueUsdc ?? 0)),
    positions: sum(accounts, a => a.perps.length), exposureUsd: usd(sum(accounts, a => sum(a.perps, p => p.valueUsdc))), unrealizedUsd: usd(sum(accounts, a => sum(a.perps, p => p.unrealizedPnlUsdc))),
  };
}
