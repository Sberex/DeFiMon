import { expect, it } from 'vitest';
import { aaveDiscoveryModes } from '../server/aave-discovery-modes';
import { readHyperLend } from '../server/adapters/hyperlend';
import { aavePoolAt, aavePoolNamed, aavePoolOf, aavePools } from '../server/deployments/aave-pools';
import { HYPERLEND, HYPERLEND_LOOPS } from '../server/deployments/hyperlend';
import { networks } from '../server/networks';
import type { ChainClient } from '../server/rpc';
import { createSavingsRateService } from '../server/savings-rates';
import { configuredTokenRegistry, isSavingsAsset } from '../server/token-registry';
import { marketAlertsSupported } from '../src/alert-support';
import { positionLinks } from '../src/position-links';
import type { DiscoveryMarket } from '../src/market-discovery';

const wallet = `0x${'1'.repeat(40)}` as const, other = `0x${'9'.repeat(40)}`, mine = `0x${'a'.repeat(40)}`, handedOver = `0x${'b'.repeat(40)}`;
const KHYPE = configuredTokenRegistry.kHYPE!.addresses.hyperevm!, WHYPE = networks.hyperevm.wrappedNative, coin = 10n ** 18n, usd = 10n ** 8n;
/** An account in the core pool: kHYPE at $50 behind a WHYPE loan at $40. */
const accounts: Record<string, { supplied: bigint; borrowed: bigint; health: bigint }> = { [wallet]: { supplied: 10n, borrowed: 5n, health: 185n }, [mine]: { supplied: 100n, borrowed: 100n, health: 125n }, [handedOver]: { supplied: 7n, borrowed: 1n, health: 999n } };
function chain(more: (call: { functionName: string; address: string; args: readonly unknown[] }) => unknown = () => undefined) {
  const asked: string[] = [];
  const client = { readContract: async (call: { functionName: string; address: string; args: readonly unknown[]; blockNumber: bigint }) => {
    expect(call.blockNumber).toBe(5n); asked.push(`${call.functionName}@${call.address}`);
    const own = more(call); if (own instanceof Error) throw own; if (own !== undefined) return own;
    const of = (user: unknown) => accounts[String(user).toLowerCase()]!, first = call.args?.[0];
    switch (call.functionName) {
      case 'getUserStrategyManagers': return [mine, handedOver];
      case 'owner': return call.address === mine ? wallet : other;
      case 'getPool': return HYPERLEND.pool;
      case 'getPriceOracle': case 'getPoolDataProvider': return HYPERLEND.provider;
      case 'getUserAccountData': { const a = of(first); return [a.supplied * 50n * usd, a.borrowed * 40n * usd, 0n, 7400n, 7000n, a.health * 10n ** 16n]; }
      case 'getUserEMode': return 0n;
      case 'BASE_CURRENCY_UNIT': return usd;
      case 'getAllReservesTokens': return [{ symbol: 'kHYPE', tokenAddress: KHYPE }, { symbol: 'WHYPE', tokenAddress: WHYPE }];
      case 'getUserReserveData': { const a = of(call.args[1]), lent = first === KHYPE; return [lent ? a.supplied * coin : 0n, 0n, lent ? 0n : a.borrowed * coin, 0n, 0n, 0n, 0n, 0, lent]; }
      case 'getReserveConfigurationData': return [18n, 7000n, 7400n, 11000n, 1000n, true, true, false, true, false];
      case 'getAssetPrice': return (first === KHYPE ? 50n : 40n) * usd;
      case 'getReserveData': return [0n, 0n, 0n, 0n, 0n, 0n, 10n ** 25n, 0n, 0n, 0n, 0n, 0];
      default: throw Error(call.functionName);
    }
  } } as unknown as ChainClient;
  return { client, asked };
}

it('reads the core pool and each HyperLoop position with its own health factor', async () => {
  const { client, asked } = chain(), result = await readHyperLend(client, wallet, 5n);
  expect(result).toMatchObject({ id: 'hyperlend', name: 'HyperLend', status: 'ok' }); expect(result.coverage).toContain('Isolated pairs');
  // The second contract was handed to somebody else, so its money isn't the wallet's.
  expect(result.positions.map(p => [p.id, p.label, p.suppliedUsd, p.debtUsd, p.healthFactor])).toEqual([['hyperlend-main', 'Core pool', 500, 200, 1.85], [`hyperlend-loop-${mine}`, 'HyperLoop', 5000, 4000, 1.25]]);
  expect(result.positions[1]!.notes[0]).toContain(mine); expect(result.positions[1]!.forcedSale).toMatchObject({ closes: 'half', allUnderUsd: 2000 });
  expect(asked).toContain(`getUserStrategyManagers@${HYPERLEND_LOOPS}`); expect(asked).not.toContain(`getPool@${networks.ethereum.aaveProvider}`);
});
it('keeps the core pool when the loops can’t be read, and says so', async () => {
  const result = await readHyperLend(chain(c => c.functionName === 'getUserStrategyManagers' ? Error('secret') : undefined).client, wallet, 5n);
  expect(result).toMatchObject({ status: 'partial', balanceDiscoveryComplete: false }); expect(result.positions).toHaveLength(1); expect(result.message).toMatch(/HyperLoop.*unknown/); expect(JSON.stringify(result)).not.toContain('secret');
});
it('finds the pool, the owner of the loan and the lender’s name of every copy of Aave v3', () => {
  expect(aavePoolOf('hyperevm', 'hyperlend-main')).toMatchObject({ protocol: 'hyperlend', provider: HYPERLEND.provider });
  expect(aavePoolOf('hyperevm', `hyperlend-loop-${mine}`)!.account!.toLowerCase()).toBe(mine);
  expect(aavePoolOf('ethereum', 'aave-main')).toEqual({ protocol: 'aave-v3', provider: networks.ethereum.aaveProvider });
  for (const p of aavePools) { expect(aavePoolOf(p.network, `${p.id}-main`)).toMatchObject({ protocol: p.protocol, copy: p }); expect(aavePoolNamed(p.network, p.market)).toBe(p); expect(aavePoolAt(p.network, p.pool.toLowerCase())).toBe(p); expect(networks[p.network].protocolIds).toContain(p.protocol); }
  // A copy on one network is never read on another, and other lenders are left alone.
  for (const [network, id] of [['ethereum', 'hyperlend-main'], ['base', 'aave-horizon-main'], ['arbitrum', 'spark-main'], ['hyperevm', 'morpho-market-0x1'], ['ethereum', `aave-loop-${mine}`]] as const) expect(aavePoolOf(network, id)).toBeNull();
});
it('alerts and links know the core pool and the loops', () => {
  expect(marketAlertsSupported('hyperevm', 'hyperlend', 'hyperlend-main')).toBe(true); expect(marketAlertsSupported('hyperevm', 'hyperlend', `hyperlend-loop-${mine}`)).toBe(true); expect(marketAlertsSupported('ethereum', 'hyperlend', 'hyperlend-main')).toBe(false);
  const at = (id: string) => positionLinks('hyperlend', 'HyperEVM', { id, marketAddress: HYPERLEND.pool, assets: [], notes: [] } as never)[0];
  expect(at('hyperlend-main')).toMatchObject({ address: HYPERLEND.pool, url: 'https://app.hyperlend.finance/dashboard' }); expect(at(`hyperlend-loop-${mine}`)).toMatchObject({ address: mine, url: 'https://app.hyperlend.finance/hyperloop' });
});
it('asks the pool for its efficiency modes where no contract lists them', async () => {
  const limits: Record<number, [number, number]> = { 1: [8270, 9000], 5: [8713, 9000] }, labels: Record<number, string> = { 1: 'HYPE correlated', 5: 'kHYPE / HYPE' };
  const client = { readContract: async ({ functionName, args, address }: { functionName: string; args: [number | string]; address: string }) => {
    if (functionName === 'getPool') return HYPERLEND.pool; expect(address).toBe(HYPERLEND.pool);
    const id = args[0] as number, [ltv, liquidationThreshold] = limits[id] ?? [0, 0];
    switch (functionName) {
      case 'getEModeCategoryCollateralConfig': return { ltv, liquidationThreshold, liquidationBonus: ltv ? 10500 : 0 };
      case 'getEModeCategoryLabel': return labels[id];
      case 'getEModeCategoryCollateralBitmap': return 1n << 8n; case 'getEModeCategoryBorrowableBitmap': return id === 5 ? 1n : 2n; case 'getEModeCategoryLtvzeroBitmap': return 0n;
      case 'getReserveData': return { id: args[0] === KHYPE ? 8 : 0 };
      default: throw Error(functionName);
    }
  } } as unknown as ChainClient;
  const market = { protocol: 'HyperLend', network: 'hyperevm', market: HYPERLEND.pool, supplyAsset: { address: KHYPE }, borrowAsset: { address: WHYPE }, lltv: 0.74, collateralLtv: 0.7 } as unknown as DiscoveryMarket;
  const found = await aaveDiscoveryModes([market], client, 'hyperevm', 5n);
  // WHYPE can't be borrowed in the first mode of this example.
  expect(found.markets[0]!.borrowingModes).toEqual([{ id: 0, label: 'Standard collateral', ltv: 0.7, lltv: 0.74 }, { id: 5, label: 'kHYPE / HYPE', ltv: 0.8713, lltv: 0.9 }]);
});
it('counts what staked HYPE and staked AVAX gain on the coin behind them', async () => {
  for (const group of ['kHYPE', 'wstHYPE', 'beHYPE', 'sAVAX']) expect(isSavingsAsset(configuredTokenRegistry[group])).toBe(true);
  for (const group of ['WHYPE', 'WAVAX', 'UBTC', 'USDC', 'IUSD']) expect(isSavingsAsset(configuredTokenRegistry[group])).toBe(false);
  const now = 100n * 86400n, client = { getChainId: async () => 43114, getBlockNumber: async () => now / 2n, getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: blockNumber * 2n }),
    readContract: async ({ functionName, args, blockNumber }: { functionName: string; args: [bigint]; blockNumber: bigint }) => { expect([functionName, args[0]]).toEqual(['getPooledAvaxByShares', coin]); return blockNumber === now / 2n ? 1_010n * 10n ** 15n : coin; } } as unknown as ChainClient;
  const quote = await createSavingsRateService({ clientFor: () => client, registry: { sAVAX: configuredTokenRegistry.sAVAX! } }).quote('sAVAX', { network: 'avalanche' });
  expect(quote.apr).toBeCloseTo(0.01 * 365 / 30, 9); expect(quote.source).toMatchObject({ kind: 'staked-share', chain: 'Avalanche' });
});
