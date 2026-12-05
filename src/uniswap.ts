import type { ChainName, NetworkId } from "./types";
export interface UniswapToken {
  address: string;
  symbol: string;
  decimals: number;
  balance: number;
  fees: number | null;
  priceUsd: number | null;
  valueUsd: number | null;
  feesUsd: number | null;
}
export interface UniswapPosition {
  id: string;
  version: 2 | 3 | 4;
  pool: string;
  manager: string;
  tokenId?: string;
  liquidity: string;
  tokens: UniswapToken[];
  liquidityUsd: number | null;
  feesUsd: number | null;
  netValueUsd: number | null;
  feeApr30d?: import('./uniswap-fee-apr').FeeAprQuote;
  feeTier: number;
  inRange: boolean | null;
  tickLower?: number;
  tickUpper?: number;
  hooks?: string;
  url: string;
  notes: string[];
}
export interface UniswapResult {
  network: NetworkId;
  chain: ChainName;
  version: 2 | 3 | 4;
  status: "ok" | "partial" | "error";
  blockNumber: string | null;
  positions: UniswapPosition[];
  coverage: string;
  message?: string;
  receiptTokens: string[];
}
export function uniswapTotals(results: UniswapResult[] = []) {
  const positions = results.flatMap((r) => r.positions),
    known = positions.filter((p) => p.netValueUsd !== null);
  return {
    valueUsd: known.reduce((s, p) => s + p.netValueUsd!, 0),
    hasKnown: known.length > 0 || results.some((r) => r.status === "ok"),
    partial:
      results.some((r) => r.status !== "ok") ||
      known.length !== positions.length,
  };
}
