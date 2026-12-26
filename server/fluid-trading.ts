import parameters from '../config/config.json' with { type: 'json' };
import type { Address } from 'viem';
import type { ShareMonth } from '../src/pool-trading.js';
import type { NetworkId } from '../src/types.js';
import { dexResolverAbi } from './abis/fluid.js';
import { fluidDexRatesAbi } from './abis/fluid-rates.js';
import { tokenMetadata } from './market-liquidity.js';
import { networks } from './networks.js';
import type { ChainClient } from './rpc.js';
import { savingsRateService, type Snapshot } from './savings-rates.js';
/**
 * One share of a Fluid pool, now and 30 days ago: the coins it stands for, and the interest those coins earned or cost in
 * between. No wallet is involved: the readings belong to the pool, so everybody shares them.
 */
export interface SharePool { side: 'collateral' | 'loan'; pool: Address; vault: Address; coins: readonly [Address, Address] }
const KEEP_MS = parameters.loanRates.averageCacheMinutes * 60_000, RETRY_MS = 60_000, MOST_KEPT = 1_000, LEAST_DAYS = parameters.loanRates.averageMinimumDays, OWN = /^0x(?:0{40}|e{40})$/i;
interface Share { perShare: number[]; /** Null for coins that the pool holds without interest. */ index: (number | null)[] }
async function readShare(client: ChainClient, dex: Address, s: SharePool, block: bigint): Promise<Share> {
  const at = { address: dex, blockNumber: block } as const, args = [s.pool, s.vault] as const;
  const state = client.simulateContract({ ...at, abi: dexResolverAbi, functionName: 'getDexState', args: [s.pool] }).then(r => r.result);
  if (s.side === 'collateral') {
    const [r, d] = await Promise.all([state, client.readContract({ ...at, abi: fluidDexRatesAbi, functionName: 'getUserSupplyData', args })]);
    return { perShare: [r.token0PerSupplyShare, r.token1PerSupplyShare].map(Number), index: [d.liquidityUserSupplyDataToken0.modeWithInterest ? Number(d.liquidityTokenData0.supplyExchangePrice) : null, d.liquidityUserSupplyDataToken1.modeWithInterest ? Number(d.liquidityTokenData1.supplyExchangePrice) : null] };
  }
  const [r, d] = await Promise.all([state, client.readContract({ ...at, abi: fluidDexRatesAbi, functionName: 'getUserBorrowData', args })]);
  return { perShare: [r.token0PerBorrowShare, r.token1PerBorrowShare].map(Number), index: [d.liquidityUserBorrowDataToken0.modeWithInterest ? Number(d.liquidityTokenData0.borrowExchangePrice) : null, d.liquidityUserBorrowDataToken1.modeWithInterest ? Number(d.liquidityTokenData1.borrowExchangePrice) : null] };
}
export type ReadShareMonth = (network: NetworkId, share: SharePool) => Promise<ShareMonth | null>;
export function createFluidTrading(snapshot: (network: NetworkId, fallback?: boolean) => Promise<Snapshot>, now = Date.now, decimalsOf = async (client: ChainClient, token: Address, block: bigint) => OWN.test(token) ? 18 : (await tokenMetadata(client, token, block)).decimals): ReadShareMonth {
  const kept = new Map<string, { expires: number; month: Promise<ShareMonth | null> }>();
  const load = async (network: NetworkId, s: SharePool, fallback = false): Promise<ShareMonth | null> => {
    try {
      const { client, start, end } = await snapshot(network, fallback), days = Number(end.timestamp - start.timestamp) / 86_400, dex = networks[network].fluid.dex;
      const [before, after, decimals] = await Promise.all([readShare(client, dex, s, start.number), readShare(client, dex, s, end.number), Promise.all(s.coins.map(c => decimalsOf(client, c, end.number)))]);
      // The resolver answers with zeros when it could not work the pool out, and a pool without shares then says nothing.
      if (!(days >= LEAST_DAYS) || [before, after].some(r => r.perShare.every(n => !n))) return null;
      return { days, coins: s.coins.map((address, i) => {
        const from = before.index[i], to = after.index[i], growth = from == null || to == null ? 0 : to / from - 1;
        if (!Number.isFinite(growth)) throw new Error('Unreadable interest of the pool');
        return { address, then: before.perShare[i]! / 10 ** decimals[i]!, now: after.perShare[i]! / 10 ** decimals[i]!, interest: growth };
      }) };
    } catch { return fallback || network !== 'ethereum' ? null : load(network, s, true); }
  };
  return (network, s) => {
    const key = `${network}:${s.side}:${s.pool}:${s.vault}`.toLowerCase(), found = kept.get(key);
    if (found && found.expires > now()) return found.month;
    if (kept.size >= MOST_KEPT) kept.delete(kept.keys().next().value!);
    const entry = { expires: now() + KEEP_MS, month: load(network, s) }; kept.set(key, entry);
    void entry.month.then(m => { if (!m) entry.expires = now() + RETRY_MS; });
    return entry.month;
  };
}
export const fluidTrading = createFluidTrading((network, fallback) => savingsRateService.snapshot(network, fallback));
