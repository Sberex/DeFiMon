import { zeroAddress, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { PoolPosition } from '../../src/pools.js';
import type { ChainClient } from '../rpc.js';
import { networks } from '../networks.js';
import { walletPrices } from '../wallet-prices.js';
export type Prices = (address: string) => number | null;
/** Today's prices of the coins inside pools, from the same place as the rest of the wallet. */
export async function poolPrices(client: ChainClient, network: NetworkId, block: bigint, coins: { address: string; decimals: number }[], ask: typeof walletPrices = walletPrices): Promise<Prices> {
  const of = (address: string) => (address.toLowerCase() === zeroAddress ? networks[network].wrappedNative : address) as Address;
  const found = coins.length ? await ask(client, network, block, coins.map(c => ({ address: of(c.address), decimals: c.decimals }))).catch(() => new Map<string, number>()) : new Map<string, number>();
  return address => found.get(of(address).toLowerCase()) ?? null;
}
const value = (amount: number | null, price: number | null) => amount === 0 ? 0 : amount === null || price === null ? null : amount * price;
const sum = (values: (number | null)[]) => values.some(v => v === null) ? null : values.reduce<number>((s, v) => s + v!, 0);
/**
 * Net value = the coins + the fees that wait + the rewards that wait. A coin without a price makes it unknown. A reward
 * without a price does not: it stays visible as unknown and is left out of the sum.
 */
export function valuePosition(p: PoolPosition, price: Prices) {
  for (const t of p.tokens) { t.priceUsd = price(t.address); t.valueUsd = value(t.balance, t.priceUsd); t.feesUsd = value(t.fees, t.priceUsd); }
  for (const r of p.rewards ?? []) { r.priceUsd = price(r.address); r.valueUsd = value(r.amount, r.priceUsd); }
  p.liquidityUsd = sum(p.tokens.map(t => t.valueUsd)); p.feesUsd = sum(p.tokens.map(t => t.feesUsd));
  if (p.rewards) p.rewardsUsd = p.rewards.reduce((s, r) => s + (r.valueUsd ?? 0), 0);
  const main = sum([p.liquidityUsd, p.feesUsd]);
  // A coin that can't be moved has no certain value. A hook that refuses today does not take the coins away.
  p.netValueUsd = main === null || p.exit?.by === 'coin' ? null : main + (p.rewardsUsd ?? 0);
}
