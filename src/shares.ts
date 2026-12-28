import type { PoolPosition, PoolResult } from './pools';
/**
 * Shares of products that sell options or stand against traders with everybody's money (docs/derivatives/derivatives-specification.md, part
 * "Vaults, pools and staking"). They are pool positions with one more block, so every total counts them like any other pool.
 */
export interface ShareMoney { address: string; symbol: string; amount: number; usd: number | null }
/** An option that the product has sold: only the part that belongs to this wallet. */
export interface SoldOption {
  /** What the buyer may sell (put) or buy (call), and its price now. */
  address: string; symbol: string; priceUsd: number | null;
  put: boolean; quantity: number;
  /** The agreed price, in `strikeSymbol` and in dollars. */
  strike: number; strikeSymbol: string; strikeUsd: number | null;
  /** Unix seconds. */
  expiry: number;
  /** On the last day as things stand now, the option is used. */
  used: boolean | null;
}
export interface TradingShare {
  kind: 'options';
  shares: number;
  /** Where the shares are; every share is counted once. */
  places: { where: 'wallet' | 'collect' | 'leaving'; shares: number }[];
  /** What one share is worth now, in dollars. */
  perShareUsd: number | null;
  /** The price that the product itself has set, which can be days old. Shown and never counted. */
  official: { usd: number | null; at: number } | null;
  /** What the shares hold; money that waits to become shares; money that is ready to be collected. Together they are the net value. */
  held: ShareMoney[]; queued: ShareMoney[]; ready: ShareMoney[];
  /** What was paid in for shares that were not collected yet, and when they were made. */
  paid?: { coins: ShareMoney[]; usd: number | null; at: number };
  options: SoldOption[];
  /** What the result is compared with, in words: "keeping USDC". */
  against: string;
  /** How the money comes out, in one or two sentences. */
  exit: string;
}
/** The products by their id in public/protocol-logos, with the name of the company behind them. */
const COMPANIES: Record<string, string> = { rysk: 'Rysk' };
export const isShares = (r: Pick<PoolResult, 'exchange'>) => r.exchange in COMPANIES;
export const shareCompany = (r: Pick<PoolResult, 'exchange' | 'name'>) => COMPANIES[r.exchange] ?? r.name;
/** Known dollars of a list; null when one of them has no price. */
export const usdOf = (list: ShareMoney[]) => list.some(m => m.usd === null) ? null : list.reduce((s, m) => s + m.usd!, 0);
/** Falls of the coin after which a sold put starts to cost money (0.215 is 21.5%); null when nothing is at risk that way. */
export function roomOfPuts(options: SoldOption[]): { symbol: string; fall: number; strikeUsd: number } | null {
  const rooms = options.flatMap(o => o.put && o.priceUsd && o.strikeUsd !== null && o.priceUsd >= o.strikeUsd ? [{ symbol: o.symbol, fall: 1 - o.strikeUsd / o.priceUsd, strikeUsd: o.strikeUsd }] : []);
  return rooms.sort((a, b) => a.fall - b.fall)[0] ?? null;
}
/** What is left of the options' part of a share when their coins fall by `fall` on the last day (0.5 is 50%). */
export function afterCoinFall(share: TradingShare, fall: number): number | null {
  const now = usdOf(share.held); if (now === null || share.options.some(o => o.priceUsd === null || o.strikeUsd === null)) return null;
  const coins = share.held.reduce((s, m) => s + (share.options.some(o => o.address === m.address) ? m.usd! * fall : 0), 0);
  const puts = share.options.reduce((s, o) => s + (o.put && !o.used ? o.quantity * Math.max(0, o.strikeUsd! - o.priceUsd! * (1 - fall)) : 0), 0);
  return Math.max(0, now - coins - puts);
}
export const shareOf = (p: PoolPosition) => p.share ?? null;
