import { formatUnits, type Address } from 'viem';
import type { NetworkId } from '../src/types.js';
import { dolomiteAbi, dolomiteCoinAbi } from './abis/dolomite.js';
import type { DolomiteAccount } from './dolomite-accounts.js';
import { dolomiteDeployments } from './deployments/dolomite.js';
import { perSecondApr } from './rates.js';
import type { ChainClient } from './rpc.js';

/** The markets of Dolomite and what is in its accounts. Used for a wallet's positions, for their pools and for the test of a full market. */
interface Coin { address: Address; symbol: string; decimals: number }
export interface DolomiteMarket {
  id: bigint; /** The coin that Dolomite counts. */ token: Address; /** What it is worth: the same coin, or the one that lies in a wallet's own vault. */ coin: Coin; decimals: number;
  /** Each wallet has its own vault for this coin, which owns the accounts with it. It is never lent out. */ vault: boolean;
}
export interface DolomiteMarketToday extends DolomiteMarket {
  /** Dollars for one coin, from the lender's own price source. */ priceUsd: number | null; supplied: number; borrowed: number; /** What the contract could pay out now. */ free: number;
  borrowApr: number; supplyApr: number; /** Counts with this much more behind a loan, or less as collateral: 0.0625 is 6.25%. */ marginPremium: number;
}
const WAD = 1e18;
/** Accounts asked in one request. */
const TOGETHER = 60;
export const partOf = (raw: { value: bigint }) => Number(raw.value) / WAD;
export const coinsOf = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals));
export const marginOf = (network: NetworkId) => { const found = dolomiteDeployments[network]; if (!found) throw Error('Dolomite is not on this network'); return found; };

export type ReadDolomiteMarkets = (client: ChainClient, network: NetworkId, blockNumber: bigint) => Promise<DolomiteMarket[]>;
/** The markets by number. New ones come at the end and none is ever taken away, so only the new ones are read. */
export function createDolomiteMarkets(): ReadDolomiteMarkets {
  const known = new Map<NetworkId, DolomiteMarket[]>();
  return async (client, network, blockNumber) => {
    const before = known.get(network) ?? [], count = Number(await client.readContract({ address: marginOf(network).margin, abi: dolomiteAbi, functionName: 'getNumMarkets', blockNumber }));
    if (count <= before.length) return before.slice(0, count);
    const all = [...before, ...await newMarkets(client, network, before.length, count, blockNumber)]; if (all.length > (known.get(network)?.length ?? 0)) known.set(network, all); return all;
  };
}
/** One memory for all wallet checks. */
export const dolomiteMarkets = createDolomiteMarkets();
async function newMarkets(client: ChainClient, network: NetworkId, from: number, count: number, blockNumber: bigint): Promise<DolomiteMarket[]> {
  const contract = { address: marginOf(network).margin, abi: dolomiteAbi } as const;
  const ids = Array.from({ length: count - from }, (_, i) => BigInt(from + i));
  const tokens = await client.multicall({ contracts: ids.map(id => ({ ...contract, functionName: 'getMarketTokenAddress' as const, args: [id] as const })), blockNumber, allowFailure: false, batchSize: 0 });
  const [own, inside] = await Promise.all([
    client.multicall({ contracts: tokens.flatMap(address => [{ address, abi: dolomiteCoinAbi, functionName: 'symbol' as const }, { address, abi: dolomiteCoinAbi, functionName: 'decimals' as const }]), blockNumber, allowFailure: false, batchSize: 0 }),
    client.multicall({ contracts: tokens.map(address => ({ address, abi: dolomiteCoinAbi, functionName: 'UNDERLYING_TOKEN' as const })), blockNumber, allowFailure: true, batchSize: 0 }),
  ]);
  const vaults = inside.map(r => r.status === 'success' ? r.result as Address : null), names = await client.multicall({ contracts: vaults.filter(v => v !== null).map(address => ({ address, abi: dolomiteCoinAbi, functionName: 'symbol' as const })), blockNumber, allowFailure: false, batchSize: 0 });
  let named = 0; return tokens.map((token, i): DolomiteMarket => {
    const symbol = own[i * 2] as string, decimals = Number(own[i * 2 + 1]), real = vaults[i]; return { id: ids[i]!, token, decimals, vault: !!real, coin: real ? { address: real, symbol: names[named++] as string, decimals } : { address: token, symbol, decimals } };
  });
}
/** Rates, size and price of these markets at one block, with the interest up to it. */
export async function dolomiteToday(client: ChainClient, network: NetworkId, markets: DolomiteMarket[], blockNumber: bigint): Promise<DolomiteMarketToday[]> {
  const { margin, ownLimits } = marginOf(network), contract = { address: margin, abi: dolomiteAbi } as const; if (!markets.length) return [];
  const reads = ['getMarketTotalPar', 'getMarketCurrentIndex', 'getMarketPrice', 'getMarketInterestRate', 'getMarketMarginPremium'] as const;
  const [earns, facts, held, own] = await Promise.all([
    client.readContract({ ...contract, functionName: 'getEarningsRate', blockNumber }),
    client.multicall({ contracts: markets.flatMap(m => reads.map(functionName => ({ ...contract, functionName, args: [m.id] as const }))), blockNumber, allowFailure: false, batchSize: 0 }),
    client.multicall({ contracts: markets.map(m => ({ address: m.token, abi: dolomiteCoinAbi, functionName: 'balanceOf' as const, args: [margin] as const })), blockNumber, allowFailure: false, batchSize: 0 }),
    ownLimits ? client.multicall({ contracts: markets.map(m => ({ ...contract, functionName: 'getMarketEarningsRateOverride' as const, args: [m.id] as const })), blockNumber, allowFailure: false, batchSize: 0 }) : [],
  ]);
  return markets.map((m, i) => {
    const [total, index, price, rate, premium] = facts.slice(i * reads.length, (i + 1) * reads.length) as [{ borrow: bigint; supply: bigint }, { borrow: bigint; supply: bigint }, { value: bigint }, { value: bigint }, { value: bigint }];
    const supplied = coinsOf(total.supply, m.decimals) * Number(index.supply) / WAD, borrowed = coinsOf(total.borrow, m.decimals) * Number(index.borrow) / WAD, borrowApr = borrowed > 0 ? perSecondApr(rate.value) : 0;
    // Lenders share a fixed part of the interest. The rest is kept by Dolomite.
    const share = own[i] && own[i].value > 0n ? partOf(own[i]) : partOf(earns);
    return { ...m, priceUsd: price.value > 0n ? Number(formatUnits(price.value, 36 - m.decimals)) : null, supplied, borrowed, free: coinsOf(held[i]!, m.decimals), borrowApr, supplyApr: supplied > 0 ? borrowApr * share * Math.min(1, borrowed / supplied) : 0, marginPremium: partOf(premium) };
  });
}
export interface DolomiteBalance { market: bigint; /** Below zero: borrowed. */ amount: bigint }
/** What is in these accounts, interest included. */
export async function dolomiteBalances(client: ChainClient, network: NetworkId, accounts: DolomiteAccount[], blockNumber: bigint): Promise<DolomiteBalance[][]> {
  const { margin } = marginOf(network), out: DolomiteBalance[][] = [];
  for (let i = 0; i < accounts.length; i += TOGETHER) {
    const rows = await client.multicall({ contracts: accounts.slice(i, i + TOGETHER).map(({ owner, number }) => ({ address: margin, abi: dolomiteAbi, functionName: 'getAccountBalances' as const, args: [{ owner: owner as Address, number }] as const })), blockNumber, allowFailure: false, batchSize: 0 });
    for (const [markets, , , amounts] of rows) out.push(markets.map((market, n) => ({ market, amount: amounts[n]!.sign ? amounts[n]!.value : -amounts[n]!.value })).filter(b => b.amount !== 0n));
  }
  return out;
}
