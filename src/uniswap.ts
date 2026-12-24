import type { PoolPosition, PoolResult, PoolToken } from "./pools";
import { poolTotals } from "./pools";
import type { ChainName, NetworkId } from "./types";
export type UniswapToken = PoolToken;
export interface UniswapPosition extends PoolPosition {
  version: 2 | 3 | 4;
  manager: string;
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
export const uniswapTotals = (results: UniswapResult[] = []) => poolTotals(results);
/** Uniswap in the form every exchange has. On Plasma the pools belong to Oku, which runs the same contracts. */
export const uniswapPools = (results: UniswapResult[] = []): PoolResult[] => results.map(({ version, ...r }) => ({ ...r, exchange: "uniswap", name: `${r.network === "plasma" ? "Oku · " : ""}Uniswap v${version}` }));
/** All liquidity positions of a wallet: Uniswap, then every other exchange. */
export const allPools = (portfolio: { uniswap?: UniswapResult[]; liquidity?: PoolResult[] } | null | undefined): PoolResult[] => [...uniswapPools(portfolio?.uniswap), ...(portfolio?.liquidity ?? [])];
