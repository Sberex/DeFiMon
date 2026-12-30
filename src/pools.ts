import type { ChainName, NetworkId } from './types';
import type { TradingShare } from './shares';
/**
 * Liquidity pool positions on every exchange DeFiMon reads (DeFiMon Manifest, rules 40-47; docs/amms/liquidity-pools.md).
 * A pool position is worth the coins its owner would take out. Its profit is two readings of the pool, now and 30 days
 * ago, both at today's prices, against holding the same coins.
 */
export interface PoolToken {
  address: string;
  symbol: string;
  decimals: number;
  balance: number;
  /** Fees that wait beside the pool; 0 where the pool keeps them in its balances, null when they could not be read. */
  fees: number | null;
  priceUsd: number | null;
  valueUsd: number | null;
  feesUsd: number | null;
}
/** Coins a farm or gauge has already earned for the position and still holds. */
export interface PoolReward { address: string; symbol: string; amount: number | null; priceUsd: number | null; valueUsd: number | null }
/** What the position made over the last days at its present size. All amounts in USD at today's prices. */
export interface PoolProfit {
  days: number; startBlock: string; endBlock: string;
  /** Average of the position's worth at both ends. */
  averageUsd: number;
  /** Trading fees and impermanent loss together: the difference from holding the same coins. */
  resultUsd: number;
  /** Null where the pool can't tell fees from other income (Fluid adds lending interest). */
  feesUsd: number | null;
  impermanentLossUsd: number | null;
  /** What the coins earned by themselves, such as sUSDe. A holder gets it too, so it is not part of the result. */
  coinYieldUsd?: number;
  /** Rewards earned in the same days, beside the result. Null when there are rewards that could not be read. */
  rewardsUsd?: number | null;
}
/**
 * What Merkl pays this position now, on the worth of its liquidity (docs/rewards/merkl-rewards-specification.md, "Pools"). A pool's average is
 * not a position's rate: the reward is divided by fees earned and by the amount of each coin. `paid`: the estimate was far from what
 * Merkl paid the day before, so that amount is used.
 */
export interface PoolMerkl {
  /** 0.05 is 5% a year. */
  apr: number; monthlyUsd: number | null;
  parts: { id: string; name: string; url: string; endsAt: string; apr: number; basis: 'share' | 'estimate' | 'paid'; /** The average of everybody in the pool. */ averageApr: number }[];
  /** What Merkl paid this wallet for the same pools on the last full day, for all its positions there. */
  paid?: { day: string; usd: number };
}
/** What a simulated withdrawal gave. Nothing is signed or sent. */
export interface PoolExit { outcome: 'pays' | 'differs' | 'refused' | 'unknown'; /** Who refused: the pool's hook or a coin itself. */ by?: 'hook' | 'coin' }
/**
 * A share of a product that takes one coin and trades it with a loan that all its owners have together (Yieldbasis; Manifest
 * rules 54 to 57). In `tokens` the loan is taken off the second coin, which is often below zero. The loan is not the owner's debt.
 */
export interface PooledLoan {
  /** The number of the market at the protocol. */
  market: number;
  /** The coin that was put in, and how many of it the share is worth. */
  coin: string; amount: number | null;
  /** The product's own figure. Shown and never counted. */
  bookUsd: number | null;
  /** The coins inside for each dollar of net value: how many percent the share moves when the coin moves by 1%. */
  strength: number | null;
  /** What a normal withdrawal of the whole share pays now, in dollars. Null: the pool refuses an amount of this size. */
  paysUsd: number | null;
  /** How much less than net value a withdrawal of about $1,000 pays (0.02 is 2%). Null when it is refused as well. */
  smallCost: number | null;
  /** The price around which the pool trades, against the market (0.5 is 50% above it), and what the pool has saved to move it. */
  middle: number | null; reserve: number | null;
  /**
   * The part of the share that is left after a sudden fall of the coin, every 5% from 0% to 95%, on the pool's own curve, and the
   * fall that leaves nothing. Left out when the pool's curve is not known.
   */
  falls?: number[]; gone?: number | null;
  /** The wallet's own account at the product that holds the share, where it is not in the wallet itself. */
  through?: string;
  /** A newer market of the same coin took its place. */
  closed?: boolean;
  /** The market was stopped: only the withdrawal in both coins works. */
  stopped?: boolean;
}
export interface PoolPosition {
  id: string;
  pool: string;
  tokenId?: string;
  /** What the pool is called where its coins don't say it (Curve). */
  name?: string;
  /** Where the pool share is staked, in words; left out when the wallet holds it. */
  stakedIn?: string;
  liquidity: string;
  tokens: PoolToken[];
  rewards?: PoolReward[];
  liquidityUsd: number | null;
  feesUsd: number | null;
  rewardsUsd?: number | null;
  netValueUsd: number | null;
  /** Millionths, as the pools count it; null when it changes or is not one number. */
  feeTier: number | null;
  inRange: boolean | null;
  /** How many bins of the pool the owner has shares of; the ticks are then the first bin and the one after the last. */
  bins?: number;
  tickLower?: number;
  tickUpper?: number;
  hooks?: string;
  /** What the hook may do, where its address doesn't say it (PancakeSwap Infinity). */
  hookClass?: HookClass;
  /** The pool keeps the trading fees in its balances, so there is nothing to claim. */
  feesInside?: boolean;
  profit?: PoolProfit;
  /**
   * What Merkl really paid for this position in the days of `profit`, or in 30 days without one. Null: Merkl's answer or a price is missing.
   * The profit is worked out for the size of today, so the payment belongs to it only when the position had that size then (`sameSize`).
   */
  merklPaid?: { usd: number | null; days: number; sameSize?: boolean };
  /** Added where the rates are shown (src/merkl-wallet.ts), never by the server. */
  merkl?: PoolMerkl;
  /** Why a Merkl programme of this pool pays the position nothing now, or why its rate is not known. */
  merklNote?: string;
  /** Places for Merkl that only the contracts tell, such as Convex's number of a pool. */
  merklPlaces?: string[];
  /** All liquidity at the pool's price now, as `liquidity` counts it. Read only where a Merkl programme needs it. */
  activeLiquidity?: string;
  /** Why there is no profit figure. */
  profitNote?: string;
  exit?: PoolExit;
  /** Only for products with a loan inside. */
  loan?: PooledLoan;
  /** Only for products that sell options or stand against traders with everybody's money (src/shares.ts). */
  share?: TradingShare;
  /** The money can't leave now (Manifest rule 46). It still counts in Net value. */
  locked?: boolean;
  /** The exchange has closed and only pays out, so the owner should leave. */
  closing?: boolean;
  url: string;
  notes: string[];
}
export interface PoolResult {
  network: NetworkId;
  chain: ChainName;
  /** The exchange's id in public/protocol-logos and its name with the version. */
  exchange: string;
  name: string;
  status: 'ok' | 'partial' | 'error';
  blockNumber: string | null;
  positions: PoolPosition[];
  coverage: string;
  message?: string;
  /** Tokens in the wallet that are these positions. They are not counted a second time. */
  receiptTokens: string[];
}

/** The pool as it was read at one block, for the whole position. Coins are whole coins, never the smallest units. */
export interface PoolReading {
  amounts: number[];
  /** Grows only with fees that stay in the pool, such as a virtual price. */
  index?: number;
  /** The worth of each coin in its own base coin, where the coin earns by itself (sUSDe in USDe). */
  rates?: (number | null)[];
  /** How much one coin has become in a wallet, for coins whose balance grows (stETH). */
  grows?: (number | null)[];
}
/**
 * The result of two readings. `paid`: the fees that a counter beside the pool collected between them, in whole coins.
 * Null when a coin of the position has no price: unknown is never zero.
 */
export function poolProfit(input: { then: PoolReading; now: PoolReading; paid?: number[] | null; prices: (number | null)[]; days: number }): Omit<PoolProfit, 'startBlock' | 'endBlock' | 'rewardsUsd'> | null {
  const { then, now, prices, days } = input, usd = (list: number[]) => list.reduce((s, v, i) => s + (v ? v * (prices[i] ?? NaN) : 0), 0);
  if (then.amounts.length !== now.amounts.length || !(days > 0)) return null;
  const grown = then.amounts.map((_, i) => { const a = then.grows?.[i], b = now.grows?.[i]; return a && b ? b / a : 1; });
  const before = usd(then.amounts), after = usd(now.amounts), held = usd(then.amounts.map((v, i) => v * grown[i])), averageUsd = (before + after) / 2;
  if (!Number.isFinite(before + after + held) || !(averageUsd > 0) || !(before > 0)) return null;
  // The coins' own growth, by their share in the position: the middle of both readings, because the shares move in between.
  const part = (list: number[], i: number, total: number) => list[i] && total > 0 ? list[i] * prices[i]! / total : 0;
  const own = then.amounts.reduce((s, _, i) => { const a = then.rates?.[i], b = now.rates?.[i], growth = (a && b ? b / a : grown[i]) - 1; return growth ? s + (part(then.amounts, i, before) + part(now.amounts, i, after)) / 2 * growth : s; }, 0);
  const paid = input.paid ? usd(input.paid) : null, grew = then.index && now.index ? averageUsd * (now.index / then.index - 1 - own) : null;
  // Less than nothing means that the coins' growth can't be told from the fees that finely. Rounding is not meant.
  const kept = grew !== null && grew < 0 ? grew > -averageUsd * 1e-6 ? 0 : null : grew;
  if (paid !== null && !Number.isFinite(paid)) return null;
  const feesUsd = paid === null && kept === null ? null : (paid ?? 0) + (kept ?? 0), resultUsd = after - held + (paid ?? 0);
  if (!Number.isFinite(resultUsd) || feesUsd !== null && !Number.isFinite(feesUsd)) return null;
  return { days, averageUsd, resultUsd, feesUsd, impermanentLossUsd: feesUsd === null ? null : resultUsd - feesUsd, ...(Math.abs(own) > 1e-9 ? { coinYieldUsd: averageUsd * own } : {}) };
}
/** An amount of the profit as a yearly rate on the average worth of the position (0.05 is 5%). */
export const yearlyRate = (usd: number, profit: Pick<PoolProfit, 'averageUsd' | 'days'>) => usd / profit.averageUsd * 365 / profit.days;

/** What the owner has more, or less, than somebody who kept the same coins: fees, impermanent loss and all rewards together. */
export const againstHolding = (profit: PoolProfit, merklPaid?: PoolPosition['merklPaid']) => profit.resultUsd + (profit.rewardsUsd ?? 0) + (merklPaid?.sameSize ? merklPaid.usd ?? 0 : 0);
/** What Merkl pays the pool positions in a month. The rest of a pool's result is known only for the past, so it has no monthly figure. */
export const poolRewardsMonthly = (results: { positions: Pick<PoolPosition, 'merkl'>[] }[]) => results.flatMap(r => r.positions).reduce((sum, p) => sum + (p.merkl?.monthlyUsd ?? 0), 0);

/** What a Uniswap v4 hook may do. Its rights are the last 14 bits of its address, so no list of hooks is needed. */
/** How a position in a pool stands, in a few words. */
export const poolState = (p: Pick<PoolPosition, 'closing' | 'locked' | 'stakedIn' | 'inRange'>) => [p.closing && 'Withdraw now', p.locked && 'Locked', p.stakedIn && 'Staked', p.inRange === true && 'In range', p.inRange === false && 'Out of range'].filter(Boolean).join(' · ') || null;
export type HookClass = 'none' | 'watches' | 'trade' | 'own-price' | 'exit' | 'payout';
export function hookClass(address: string | undefined): HookClass {
  if (!address || /^0x0{40}$/i.test(address)) return 'none';
  return hookClassOf(Number(BigInt(address) & 0x3fffn));
}
/** `rights` in Uniswap's order: 0 afterRemoveLiquidityReturnsDelta … 9 beforeRemoveLiquidity … 13 beforeInitialize. */
export function hookClassOf(rights: number): HookClass {
  const has = (...bits: number[]) => bits.some(b => rights >> b & 1);
  return has(0) ? 'payout' : has(8, 9) ? 'exit' : has(3) ? 'own-price' : has(1, 2) ? 'trade' : 'watches';
}
export const hookWords: Record<HookClass, string> = {
  none: 'No hook.',
  watches: 'The hook can change the swap fee or watch, but takes no coins.',
  trade: 'The hook can take or add coins when someone trades.',
  'own-price': 'The hook can replace the trade with its own price formula.',
  exit: 'The hook runs when you leave and can refuse it.',
  payout: 'The hook can change what you get when you leave.',
};
/** The sum of what is known. A position without a known value is left out and makes the sum partial. */
export function poolTotals(results: { status: string; positions: { netValueUsd: number | null }[] }[] = []) {
  const positions = results.flatMap(r => r.positions), known = positions.filter(p => p.netValueUsd !== null);
  return { valueUsd: known.reduce((s, p) => s + p.netValueUsd!, 0), hasKnown: known.length > 0 || results.some(r => r.status === 'ok'), partial: results.some(r => r.status !== 'ok') || known.length !== positions.length };
}
