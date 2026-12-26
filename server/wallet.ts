import { lidoLendReceiptTokens } from './deployments/lido-lend.js';
import { ethenaReceiptTokens } from './deployments/ethena.js';
import { skyReceiptTokens } from './deployments/sky.js';
import { listaDeployments, listaLegacyVaults } from './deployments/lista.js';
import { morphoFactoryAbi } from './abis/morpho.js';
import { sparkVaults } from './deployments/spark.js';
import { aavePools } from './deployments/aave-pools.js';
import { formatUnits, getAddress, parseAbi, zeroAddress, type Address } from 'viem';
import type {
  NetworkId,
  ProtocolResult,
  WalletBalances,
  WalletToken,
} from '../src/types.js';
import type { ChainClient } from './rpc.js';
import { networks } from './networks.js';
import {
  configuredWalletTokens,
  configuredSavingsGroup,
  configuredTokenCategory,
} from './token-registry.js';
import { aaveV4Deployment } from './deployments/aave-v4.js';
import { eulerFactoryAbi } from './abis/euler.js';
import { eulerDeployments } from './deployments/euler.js';
import { LIDO_WSTETH } from './lido-rates.js';
import { walletPrices } from './wallet-prices.js';
const tokenAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function POOL() view returns (address)',
]);
const providerAbi = parseAbi([
  'function getPoolDataProvider() view returns (address)',
  'function getPool() view returns (address)',
]);
const dataAbi = parseAbi([
  'function getAllATokens() view returns ((string symbol,address tokenAddress)[])',
]);
const lendingAbi = parseAbi([
  'function getAllFTokens() view returns (address[])',
]);
const coverage =
  'Native currency, the coins in DeFiMon’s token list, and added token contracts. This is not automatic discovery of every token. Lending receipt tokens already represented by protocol readers are excluded from wallet totals.';
export function unavailableWallet(network: NetworkId): WalletBalances {
  return {
    chain: networks[network].name,
    status: 'error',
    tokens: [],
    pricedValueUsd: null,
    unpricedCount: 0,
    interestDiscoveryComplete: false,
    coverage,
    message:
      'Wallet token balances could not be checked on this network. Their values are unknown.',
  };
}

export async function readWallet(
  client: ChainClient,
  wallet: Address,
  blockNumber: bigint,
  network: NetworkId,
  protocols: ProtocolResult[],
  extraTokens: string[] = [],
  // The only coin list: config/token-matches.json. Pendle parts come from analysis/pendle-assets.json (server/pendle.ts).
  catalog: { address: Address; symbol: string }[] = configuredWalletTokens(network),
  priceReader = walletPrices,
  excludedLiquidityTokens: string[] = [],
): Promise<WalletBalances> {
  const config = networks[network];
  // Protocol reads already retry failed multicalls. Wallet discovery needs the
  // same recovery at this pinned block before declaring yield holdings unknown.
  const retryRead = async <T>(read: () => Promise<T>): Promise<T> => {
    try { return await read(); } catch { return read(); }
  };
  const readContract: ChainClient['readContract'] = args => retryRead(() => client.readContract(args));
  const addresses = [
    ...new Map(
      [
        ...catalog,
        ...extraTokens.map((address) => ({
          address: getAddress(address.toLowerCase()),
          symbol: 'Added token',
        })),
      ].map((t) => [t.address.toLowerCase(), t]),
    ).values(),
  ].filter(
    (t) =>
      t.address.toLowerCase() !==
      networks[network].nativeTokenAddress?.toLowerCase(),
  );
  const [native, balances, aTokens, fTokens, aavePool] =
    await Promise.allSettled([
      retryRead(() => client.getBalance({ address: wallet, blockNumber })),
      (async () => {
        const contracts = addresses.map((t) => ({
          address: t.address, abi: tokenAbi, functionName: 'balanceOf' as const, args: [wallet] as const,
        }));
        const read = (selected = contracts, batchSize = 8192) => client.multicall({ contracts: selected, blockNumber, allowFailure: true, batchSize });
        let retried = false;
        let results: Awaited<ReturnType<typeof read>>;
        try { results = await read(); } catch { retried = true; results = await read(contracts, 2048); }
        if (results.length !== contracts.length) throw new Error('Incomplete wallet balances');
        const missing = results.flatMap((result, index) => result.status === 'success' ? [] : [index]);
        if (missing.length && !retried) {
          try {
            const recovered = await read(missing.map(i => contracts[i]), 2048);
            if (recovered.length === missing.length) recovered.forEach((result, i) => { if (result.status === 'success') results[missing[i]] = result; });
          } catch { /* Preserve successful reads; unresolved balances remain unknown. */ }
        }
        return results;
      })(),
      (async () => {
        if (!config.protocolIds.includes('aave-v3')) return [];
        const data = await readContract({
          address: config.aaveProvider,
          abi: providerAbi,
          functionName: 'getPoolDataProvider',
          blockNumber,
        });
        return readContract({
          address: data,
          abi: dataAbi,
          functionName: 'getAllATokens',
          blockNumber,
        });
      })(),
      config.protocolIds.includes('fluid')
        ? readContract({
            address: config.fluid.lending,
            abi: lendingAbi,
            functionName: 'getAllFTokens',
            blockNumber,
          })
        : Promise.resolve([]),
      config.protocolIds.includes('aave-v3')
        ? readContract({
            address: config.aaveProvider,
            abi: providerAbi,
            functionName: 'getPool',
            blockNumber,
          })
        : Promise.resolve(null),
    ]);
  /** The pools of this network that run Aave v3's code: Aave's own main market and its copies. */
  const lendingPools = new Map<string, string>([
    ...(aavePool.status === 'fulfilled' && aavePool.value ? [[aavePool.value, 'Aave'] as const] : []),
    ...aavePools.filter((p) => p.network === network).map((p) => [p.pool, p.name] as const),
  ].map(([pool, name]) => [pool.toLowerCase(), name]));
  const excluded = new Set<string>(
    [
      ...excludedLiquidityTokens.map(address => address.toLowerCase()),
      ...lidoLendReceiptTokens(network).map(address => address.toLowerCase()),
      ...skyReceiptTokens(network).map(address => address.toLowerCase()),
      ...ethenaReceiptTokens(network).map(address => address.toLowerCase()),
      ...[...sparkVaults[network], ...(listaLegacyVaults[network] ?? [])].map(v => v.address.toLowerCase()),
    ],
  );
  protocols
    .flatMap((p) => p.positions)
    .flatMap((p) => p.receiptTokens ?? [])
    .forEach((address) => excluded.add(address.toLowerCase()));
  if (aTokens.status === 'fulfilled')
    aTokens.value.forEach((t) => excluded.add(t.tokenAddress.toLowerCase()));
  if (fTokens.status === 'fulfilled')
    fTokens.value.forEach((t) => excluded.add(t.toLowerCase()));
  aaveV4Deployment(network).tokenizations.forEach((t) =>
    excluded.add(t.address.toLowerCase()),
  );
  config.compoundMarkets.forEach((m) => excluded.add(m.address.toLowerCase()));
  protocols
    .filter((p) => p.id === 'morpho' || p.id === 'spark')
    .flatMap((p) => p.positions)
    .forEach((p) => {
      const match = p.id.match(/^morpho-vault-(0x[0-9a-fA-F]{40})$/);
      if (match) excluded.add(match[1].toLowerCase());
    });
  protocols
    .filter((p) => p.id === 'euler')
    .flatMap((p) => p.positions)
    .flatMap((p) => p.receiptTokens ?? [])
    .forEach((address) => excluded.add(address.toLowerCase()));
  const receiptsVerified =
    aTokens.status === 'fulfilled' &&
    fTokens.status === 'fulfilled' &&
    aavePool.status === 'fulfilled';
  const rows: (WalletToken & {
    decimals: number;
    priceDecimals?: number;
    priceAddress: Address;
  })[] = [];
  const warnings = new Set<string>();
  const interestDiscoveryIssues = new Set<string>();
  let interestDiscoveryComplete = true;
  const interestCandidate = (address: string) =>
    !excluded.has(address.toLowerCase()) && (
      configuredSavingsGroup(network, address) !== undefined ||
      address.toLowerCase() === LIDO_WSTETH[network]
    );
  let omitted = 0;
  let failed = native.status === 'rejected' ? 1 : 0;
  const nativeBalance =
    native.status === 'fulfilled'
      ? Number(formatUnits(native.value, 18))
      : null;
  rows.push({
    address: 'native',
    symbol: config.nativeSymbol,
    category: config.nativeTokenAddress
      ? configuredTokenCategory(network, config.nativeTokenAddress)
      : undefined,
    decimals: 18,
    priceDecimals: config.nativeTokenDecimals ?? 18,
    priceAddress: config.wrappedNative,
    balance: nativeBalance,
    priceUsd: null,
    valueUsd: nativeBalance === 0 ? 0 : null,
  });
  if (
    balances.status !== 'fulfilled' ||
    balances.value.length !== addresses.length
  ) {
    if (addresses.some((t) => interestCandidate(t.address))) {
      interestDiscoveryComplete = false;
      interestDiscoveryIssues.add('Savings-token balance discovery failed after retry. Check this chain’s RPC connection.');
    }
    failed += addresses.length;
    omitted += addresses.length;
    warnings.add(
      'Token balance discovery failed. Additional wallet assets have not been checked.',
    );
  } else {
    const held = balances.value.flatMap((result, i) => {
      if (result.status !== 'success') {
        if (interestCandidate(addresses[i].address)) {
          interestDiscoveryComplete = false;
          interestDiscoveryIssues.add(`${addresses[i].symbol} (${addresses[i].address}): balance read failed after retry.`);
        }
        failed++;
        omitted++;
        return [];
      }
      return result.result > 0n
        ? [{ ...addresses[i], raw: result.result }]
        : [];
    });
    for (let start = 0; start < held.length; start += 4)
      await Promise.all(
        held.slice(start, start + 4).map(async (token) => {
          try {
            const [symbol, decimals] = await Promise.all([
              readContract({
                address: token.address,
                abi: tokenAbi,
                functionName: 'symbol',
                blockNumber,
              }),
              readContract({
                address: token.address,
                abi: tokenAbi,
                functionName: 'decimals',
                blockNumber,
              }),
            ]);
            if (
              decimals > 36 ||
              typeof symbol !== 'string' ||
              symbol.length > 128
            )
              throw new Error('Invalid metadata');
            let excludedReason = excluded.has(token.address.toLowerCase())
              ? 'Lending receipt token: its underlying value belongs in the protocol section.'
              : !receiptsVerified
                ? 'Excluded from totals because the lending receipt-token check is unavailable.'
                : undefined;
            if (
              !excluded.has(token.address.toLowerCase()) &&
              !receiptsVerified &&
              interestCandidate(token.address)
            ) {
              interestDiscoveryComplete = false;
              const failedChecks = [aTokens.status === 'rejected' ? 'Aave receipt-token list' : '', fTokens.status === 'rejected' ? 'Fluid receipt-token list' : '', aavePool.status === 'rejected' ? 'Aave pool identity' : ''].filter(Boolean);
              interestDiscoveryIssues.add(`Receipt classification failed after retry: ${failedChecks.join(', ')}.`);
            }
            if (
              !excludedReason &&
              lendingPools.size
            ) {
              try {
                // Both aTokens and variable/stable debt accounting tokens identify
                // their Aave pool. Debt balances must never be counted as assets.
                const pool = await client.readContract({
                  address: token.address,
                  abi: tokenAbi,
                  functionName: 'POOL',
                  blockNumber,
                });
                const lender = lendingPools.get(pool.toLowerCase());
                if (lender)
                  excludedReason =
                    `${lender} receipt or debt accounting token: excluded from wallet assets.`;
              } catch {
                /* Ordinary ERC20 tokens do not expose an Aave pool. */
              }
            }
            if (!excludedReason && protocols.some((p) => p.id === 'euler')) {
              try {
                if (
                  await readContract({
                    address: eulerDeployments[network]!.eVaultFactory,
                    abi: eulerFactoryAbi,
                    functionName: 'isProxy',
                    args: [token.address],
                    blockNumber,
                  })
                )
                  excludedReason =
                    'Euler vault receipt token: its underlying value belongs in the protocol section.';
              } catch {
                if (interestCandidate(token.address)) {
                  interestDiscoveryComplete = false;
                  interestDiscoveryIssues.add(`${token.symbol} (${token.address}): Euler factory receipt classification failed after retry.`);
                }
                excludedReason =
                  'Excluded because Euler receipt-token classification is unavailable.';
                warnings.add(
                  'Some Euler receipt checks failed. Those token values are excluded to avoid counting a deposit twice.',
                );
              }
            }
            const lista = listaDeployments[network];
            // Lista has no factory on Robinhood Chain: its one vault there is pinned and already excluded above.
            if (!excludedReason && lista && lista.factory !== zeroAddress) {
              try {
                if (
                  await readContract({
                    address: lista.factory,
                    abi: morphoFactoryAbi,
                    functionName: 'isMoolahVault',
                    args: [token.address],
                    blockNumber,
                  })
                )
                  excludedReason =
                    'Lista Earn receipt token: its underlying value belongs in the protocol section.';
              } catch {
                if (interestCandidate(token.address)) {
                  interestDiscoveryComplete = false;
                  interestDiscoveryIssues.add(`${token.symbol} (${token.address}): Lista factory receipt classification failed after retry.`);
                }
                excludedReason =
                  'Excluded because Lista receipt-token classification is unavailable.';
                warnings.add(
                  'Some Lista receipt checks failed. Those values are excluded to avoid counting a deposit twice.',
                );
              }
            }
            rows.push({
              address: token.address,
              category: configuredTokenCategory(network, token.address),
              symbol,
              decimals,
              priceAddress: token.address,
              balance: Number(formatUnits(token.raw, decimals)),
              priceUsd: null,
              valueUsd: null,
              excludedReason,
            });
          } catch {
            if (interestCandidate(token.address)) {
              interestDiscoveryComplete = false;
              interestDiscoveryIssues.add(`${token.symbol} (${token.address}): held-token symbol or decimals could not be verified after retry.`);
            }
            failed++;
            rows.push({
              address: token.address,
              category: configuredTokenCategory(network, token.address),
              symbol: token.symbol,
              decimals: 18,
              priceAddress: token.address,
              balance: null,
              priceUsd: null,
              valueUsd: null,
            });
          }
        }),
      );
  }
  if (!receiptsVerified)
    warnings.add(
      'Receipt-token classification is incomplete. ERC-20 values are excluded from the net total to avoid counting lending deposits twice.',
    );
  const toPrice = rows
    .filter((t) => !t.excludedReason && t.balance !== null && t.balance > 0)
    .map((t) => ({
      address: t.priceAddress,
      decimals: t.priceDecimals ?? t.decimals,
    }));
  const prices = toPrice.length
    ? await priceReader(client, network, blockNumber, toPrice).catch(
        () => new Map<string, number>(),
      )
    : new Map<string, number>();
  rows.forEach((token) => {
    token.priceUsd = prices.get(token.priceAddress.toLowerCase()) ?? null;
    if (
      !token.excludedReason &&
      token.balance !== null &&
      token.priceUsd !== null
    ) {
      const value = token.balance * token.priceUsd;
      token.valueUsd = Number.isFinite(value) ? value : null;
    }
  });
  if (failed)
    warnings.add(
      `${failed} token balance or metadata reads failed. Those amounts are unknown and excluded from totals.`,
    );
  const unpricedCount = rows.filter(
    (t) => !t.excludedReason && t.valueUsd === null,
  ).length;
  if (unpricedCount)
    warnings.add(
      'Some wallet token prices or balances are unavailable. Net value includes only priced amounts.',
    );
  const priced = rows.filter((t) => !t.excludedReason && t.valueUsd !== null);
  const tokens = rows
    .sort((a, b) =>
      a.address === 'native'
        ? -1
        : b.address === 'native'
          ? 1
          : a.symbol.localeCompare(b.symbol),
    )
    .map(
      ({
        decimals: _decimals,
        priceDecimals: _priceDecimals,
        priceAddress: _priceAddress,
        ...token
      }) => token,
    );
  return {
    interestDiscoveryComplete,
    interestDiscoveryIssues: interestDiscoveryIssues.size ? [...interestDiscoveryIssues] : undefined,
    chain: config.name,
    status: warnings.size ? 'partial' : 'ok',
    tokens,
    pricedValueUsd: priced.length
      ? priced.reduce((sum, token) => sum + token.valueUsd!, 0)
      : null,
    unpricedCount: unpricedCount + omitted,
    coverage,
    message: warnings.size ? [...warnings].join(' ') : undefined,
  };
}
