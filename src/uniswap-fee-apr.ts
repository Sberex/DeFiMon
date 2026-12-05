import type { NetworkId } from './types';
export interface FeeAprRequest { network: NetworkId; wallet: `0x${string}`; version: 2 | 3 | 4; pool: `0x${string}`; id: string; block: string }
export interface FeeAprQuote {
  apr: number | null; note: string; estimated: boolean;
  feesUsd?: number; averageCapitalUsd?: number; capitalUsdSeconds?: number;
  startTimestamp?: number; endTimestamp?: number; observedDays?: number;
  startBlock?: string; endBlock?: string; samples?: number;
  method?: string;
}
export interface FeeAprResponse { status: 'queued' | 'running' | 'complete'; progress?: string; quote?: FeeAprQuote }
export const FEE_APR_METHODOLOGY = 'https://github.com/Sberex/DeFiMon/blob/main/docs/uniswap-fee-apr-methodology.md';
export const YEAR_SECONDS = 365 * 86400;
/** Exposure includes all deployed liquidity, including out-of-range capital. */
export function tradingFeeApr(feesUsd: number, capitalUsdSeconds: number): number | null {
  const apr = feesUsd * YEAR_SECONDS / capitalUsdSeconds;
  return Number.isFinite(feesUsd) && feesUsd >= 0 && Number.isFinite(capitalUsdSeconds) && capitalUsdSeconds > 0 && Number.isFinite(apr) ? apr : null;
}
