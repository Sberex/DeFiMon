import parameters from '../config/config.json' with { type: 'json' };
import { loadPendleStrategyAssets } from './pendle-strategy-assets.js';
import type { PendlePtStrategyAsset } from '../src/pendle-strategy-assets.js';
import { aaveDiscoveryModes } from './aave-discovery-modes.js';
import { applyMarketMerkl } from './market-merkl.js';
import { applyPtCollateralRates } from './pendle-collateral.js';
import { slisBnbStakingApr, SLISBNB } from './slisbnb-rates.js';
import { formatUnits, type Address } from 'viem';
import type {
  DiscoveryQuery,
  DiscoveryResult,
  DiscoveryAsset,
  DiscoveryMarket,
} from '../src/market-discovery.js';
import {
  configuredTokenRegistry,
  configuredSavingsGroup,
  configuredTokenCategory,
} from './token-registry.js';
import { networkOrder, networkNames } from '../src/networks.js';
import { marketReaders } from './market-search.js';
import {
  limited,
  createAaveMarketReader,
  type Target,
  type Reader,
} from './market-readers.js';
import { clearDangers } from '../src/lending-quality.js';
import { lendingLimits } from '../src/app-config.js';
import { networks, marketProtocolIds } from './networks.js';
import { AAVE_HORIZON } from './deployments/aave-horizon.js';
import {
  CURVE_FACTORIES,
  CURVE_NAME,
  curveCoverage,
} from './deployments/curve-llamalend.js';
import { makeClient, type ChainClient } from './rpc.js';
import { tokenMetadata, liquidityTokenAbi } from './market-liquidity.js';
import { walletPrices } from './wallet-prices.js';
import { intrinsicTokenRate } from './intrinsic-rates.js';
import { lidoStakingApr, LIDO_WSTETH } from './lido-rates.js';
import type { NetworkId, IntrinsicRate } from '../src/types.js';
export function parseDiscoveryQuery(value: unknown, pendleAssets: PendlePtStrategyAsset[] = []): DiscoveryQuery {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    Object.keys(value).some((k) => !['supply', 'borrow'].includes(k))
  )
    throw Error(
      'Choose a configured Supply asset and Borrow asset, or Any asset.',
    );
  const q = value as DiscoveryQuery;
  for (const [side,v] of [['supply',q.supply],['borrow',q.borrow]] as const)
    if (
      v !== null &&
      (typeof v !== 'string' || !Object.hasOwn(configuredTokenRegistry, v) && !(side === 'supply' && pendleAssets.some(a=>a.id===v)))
    )
      throw Error(
        'Choose a configured Supply asset and Borrow asset, or Any asset.',
      );
  return { supply: q.supply, borrow: q.borrow };
}
/** A narrower search, for the plugins: some networks only, or only places to lend the coin, without every loan against it. */
export interface DiscoveryScope {
  networks?: NetworkId[];
  depositsOnly?: boolean;
}
export function discoveryTargets(
  query: DiscoveryQuery,
  network: NetworkId,
  pendleAssets: PendlePtStrategyAsset[] = [],
  scope: DiscoveryScope = {},
): Target[] {
  if (scope.networks && !scope.networks.includes(network)) return [];
  const supply =
      query.supply === null
        ? undefined
        : (pendleAssets.find(a=>a.id===query.supply && a.network===network)?.address ?? configuredTokenRegistry[query.supply]?.addresses[network]),
    borrow =
      query.borrow === null
        ? undefined
        : configuredTokenRegistry[query.borrow]?.addresses[network];
  if ((query.supply !== null && !supply) || (query.borrow !== null && !borrow))
    return [];
  const t: Target = {
    id: 'discovery-loans',
    network,
    supplied: supply ?? '*',
    borrowed: borrow ?? '*',
    supplies: supply ? [supply] : [],
    borrows: borrow ? [borrow] : [],
    allSupplies: supply ? [supply] : [],
    allBorrows: borrow ? [borrow] : [],
    discovery: true,
    anySupply: query.supply === null,
    anyBorrow: query.borrow === null,
  };
  const deposits: Target = {
    ...t,
    id: 'discovery-deposits',
    borrowed: undefined,
    anyBorrow: false,
  };
  if (scope.depositsOnly) return [{ ...deposits, largestOnly: true }];
  return query.borrow === null ? [t, deposits] : [t];
}
const valid = (address: unknown): address is Address =>
  typeof address === 'string' &&
  /^0x[\da-f]{40}$/i.test(address) &&
  !/^0x0{40}$/i.test(address);
export function createMarketDiscovery(
  options: {
    pendleAssets?: typeof loadPendleStrategyAssets;
    now?: () => number;
    clientFor?: (n: NetworkId) => ChainClient;
    sources?: typeof marketReaders;
    prices?: typeof walletPrices;
    intrinsic?: typeof intrinsicTokenRate;
    lido?: typeof lidoStakingApr;
    pt?: typeof applyPtCollateralRates;
    slis?: typeof slisBnbStakingApr;
    merkl?: typeof applyMarketMerkl;
    modes?: typeof aaveDiscoveryModes;
  } = {},
) {
  const clientFor = options.clientFor ?? makeClient,
    sources = options.sources ?? marketReaders,
    priceReader = options.prices ?? walletPrices,
    intrinsic = options.intrinsic ?? intrinsicTokenRate,
    lido = options.lido ?? lidoStakingApr,
    pt = options.pt ?? applyPtCollateralRates,
    slis = options.slis ?? slisBnbStakingApr,
    merkl = options.merkl ?? applyMarketMerkl,
    modes = options.modes ?? aaveDiscoveryModes;
  const horizon = createAaveMarketReader(
    () => AAVE_HORIZON.provider,
    'Aave Horizon',
  );
  return async (input: DiscoveryQuery, scope: DiscoveryScope = {}): Promise<DiscoveryResult> => {
    const pendleAssets = await (options.pendleAssets ?? loadPendleStrategyAssets)().catch(() => []);
    const query = parseDiscoveryQuery(input,pendleAssets),
      coverage: DiscoveryResult['coverage'] = [],
      messages: string[] = [];
    let dangerous = 0;
    const results = await Promise.all(
      networkOrder.map(async (network) => {
        const targets = discoveryTargets(query, network, pendleAssets, scope);
        if (!targets.length) return [];
        if (!CURVE_FACTORIES[network].length && sources['curve-llamalend'])
          coverage.push({
            protocol: CURVE_NAME,
            network,
            status: 'unsupported',
            message: curveCoverage(network),
          });
        try {
          const client = clientFor(network),
            [chain, block] = await Promise.all([
              client.getChainId(),
              client.getBlockNumber(),
            ]);
          if (chain !== networks[network].id) throw Error('Wrong network');
          const jobs = marketProtocolIds(network)
            .map((id) => sources[id])
            .filter(Boolean);
          if (network === 'ethereum' && !options.sources)
            jobs.push({ name: 'Aave Horizon', read: horizon });
          const rows = (
            await Promise.all(
              jobs.map(async (source) => {
                const warnings = new Set<string>();
                try {
                  const found = await source.read(
                    client,
                    network,
                    block,
                    targets,
                    (w) => warnings.add(w),
                  );
                  const kept = found
                    .filter((m) => {
                      const s = m.marketTokens?.supplied,
                        b = m.marketTokens?.borrowed;
                      const validPair =
                        valid(s) &&
                        (!b || valid(b)) &&
                        (query.supply === null ||
                          targets[0].supplied === s.toLowerCase()) &&
                        (query.borrow === null ||
                          (!!b &&
                            configuredTokenRegistry[query.borrow].addresses[
                              network
                            ] === b.toLowerCase()));
                      if (
                        !validPair ||
                        m.network !== network ||
                        m.block !== String(block) ||
                        (m.requiredTokens &&
                          [
                            ...m.requiredTokens.supplied,
                            ...m.requiredTokens.borrowed,
                          ].some((a) => !valid(a))) ||
                        !Number.isFinite(m.supplyApr) ||
                        (m.borrowApr !== null && !Number.isFinite(m.borrowApr))
                      ) {
                        warnings.add(
                          'Some market asset identities or rates could not be verified and were omitted.',
                        );
                        return false;
                      }
                      if (clearDangers(m).length) {
                        dangerous++;
                        return false;
                      }
                      return true;
                    })
                    // What stands behind the loans is only for the check above.
                    .map(({ lending, ...m }) => lending?.backing.length ? { ...m, backedBy: [...new Set(lending.backing.map((b) => b.symbol))] } : m)
                    .map((m) => {
                      if (
                        m.liquidity &&
                        (!valid(m.liquidity.token) ||
                          m.liquidity.token.toLowerCase() !==
                            (
                              m.marketTokens!.borrowed ??
                              m.marketTokens!.supplied
                            ).toLowerCase() ||
                          !Number.isFinite(m.liquidity.amount) ||
                          m.liquidity.amount < 0)
                      ) {
                        warnings.add(
                          'Some market liquidity units could not be verified; that liquidity is unavailable.',
                        );
                        return { ...m, liquidity: null };
                      }
                      return m;
                    });
                  coverage.push({
                    protocol: source.name,
                    network,
                    status: warnings.size ? 'partial' : 'ok',
                    message: warnings.size
                      ? [...warnings].join(' ')
                      : undefined,
                  });
                  return kept;
                } catch {
                  coverage.push({
                    protocol: source.name,
                    network,
                    status: 'error',
                    message:
                      'This market source could not be checked. Additional markets may exist.',
                  });
                  return [];
                }
              }),
            )
          ).flat();
          const spark = new Set(
            rows
              .filter((r) => r.protocol === 'Spark')
              .map(
                (r) =>
                  `${r.market.toLowerCase()}:${r.marketTokens?.supplied}:${r.marketTokens?.borrowed}`,
              ),
          );
          const seen = new Set<string>();
          const distinct = rows.filter((r) => {
            if (
              r.protocol === 'Morpho' &&
              spark.has(
                `${r.market.toLowerCase()}:${r.marketTokens?.supplied}:${r.marketTokens?.borrowed}`,
              )
            )
              return false;
            const key = `${r.protocol}:${r.market.toLowerCase()}:${r.route ?? ''}:${r.marketTokens?.supplied}:${r.marketTokens?.borrowed ?? ''}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
          const addresses = [
            ...new Set(
              distinct
                .flatMap((r) => [
                  r.marketTokens!.supplied,
                  ...(r.marketTokens!.borrowed
                    ? [r.marketTokens!.borrowed]
                    : []),
                  ...(r.requiredTokens?.supplied ?? []),
                  ...(r.requiredTokens?.borrowed ?? []),
                ])
                .map((a) => a.toLowerCase()),
            ),
          ];
          const metadata = new Map<
            string,
            { asset: DiscoveryAsset; decimals: number | null }
          >();
          const chunks = Array.from(
            { length: Math.ceil(addresses.length / 50) },
            (_, i) => addresses.slice(i * 50, (i + 1) * 50),
          );
          await limited(
            chunks,
            async (chunk) => {
              const results =
                typeof client.multicall === 'function'
                  ? await client.multicall({
                      contracts: chunk.flatMap((address) => [
                        {
                          address: address as Address,
                          abi: liquidityTokenAbi,
                          functionName: 'decimals' as const,
                        },
                        {
                          address: address as Address,
                          abi: liquidityTokenAbi,
                          functionName: 'symbol' as const,
                        },
                      ]),
                      blockNumber: block,
                      allowFailure: true,
                      batchSize: 8192,
                    })
                  : null;
              if (results && results.length !== chunk.length * 2)
                throw Error('Incomplete token metadata');
              await Promise.all(
                chunk.map(async (address, i) => {
                  const group = Object.entries(configuredTokenRegistry).find(
                    ([, t]) => t.addresses[network] === address,
                  )?.[0];
                  const precision = results?.[i * 2],
                    symbol = results?.[i * 2 + 1];
                  const meta = results
                    ? {
                        decimals:
                          precision?.status === 'success' &&
                          typeof precision.result === 'number' &&
                          precision.result >= 0 &&
                          precision.result <= 36
                            ? precision.result
                            : null,
                        symbol:
                          symbol?.status === 'success' &&
                          typeof symbol.result === 'string' &&
                          symbol.result.length > 0 &&
                          symbol.result.length <= 128
                            ? symbol.result
                            : null,
                      }
                    : await tokenMetadata(
                        client,
                        address as Address,
                        block,
                      ).catch(() => null);
                  if (!meta || meta.decimals === null || !meta.symbol)
                    messages.push(
                      `${networkNames[network]}: Some token metadata is unavailable; verified contract addresses are retained.`,
                    );
                  metadata.set(address, {
                    asset: {
                      address,
                      name: meta?.symbol ?? group ?? `${address.slice(0, 8)}…`,
                      category:
                        configuredTokenCategory(network, address) ?? 'Other',
                    },
                    decimals: meta?.decimals ?? null,
                  });
                }),
              );
            },
            () =>
              messages.push(
                `${networkNames[network]}: Some token metadata could not be checked; contract addresses are retained.`,
              ),
          );
          // Keep verified addresses when a metadata scan reaches its time limit.
          for (const address of addresses)
            if (!metadata.has(address))
              metadata.set(address, {
                asset: {
                  address,
                  name: address.slice(0, 10) + '…',
                  category:
                    configuredTokenCategory(network, address) ?? 'Other',
                },
                decimals: null,
              });
          const liquidityTokens = new Set(
            distinct.flatMap((row) =>
              [
                ...(row.liquidity ? [row.liquidity.token.toLowerCase()] : []),
                ...(row.vaultAssets ? [row.marketTokens!.supplied.toLowerCase()] : []),
              ],
            ),
          );
          const pricedTokens = [...metadata].flatMap(([address, m]) =>
            liquidityTokens.has(address) && m.decimals !== null
              ? [{ address: address as Address, decimals: m.decimals }]
              : [],
          );
          const prices = await priceReader(
            client,
            network,
            block,
            pricedTokens,
          ).catch(() => new Map<string, number>());
          const ptFor = (address:string) => pendleAssets.find(a=>a.network===network && a.address===address.toLowerCase());
          for(const [address,m] of metadata){const ref=ptFor(address);if(ref)m.asset={...m.asset,name:ref.symbol,pendlePt:{id:ref.id,expiry:ref.expiry,chainId:ref.chainId}};}
          const ptInput: import('../src/types.js').ProtocolResult[] = [
            {
              id: 'discovery',
              name: 'Market discovery',
              status: 'ok',
              coverage: '',
              positions: [
                {
                  id: 'discovery',
                  label: 'Discovery collateral',
                  suppliedUsd: null,
                  debtUsd: 0,
                  healthFactor: null,
                  risk: 'no-debt',
                  notes: [],
                  assets: [...metadata.values()].map((m) => ({
                    address: m.asset.address,
                    symbol: m.asset.name,
                    supplied: 1,
                    borrowed: 0,
                    priceUsd: null,
                    collateral: true,
                    liquidationThreshold: null,
                    liquidationPriceUsd: null,
                    supplyRate: { apr: 0, note: '' },
                  })),
                },
              ],
            },
          ];
          const ptAssets = (
            await pt(ptInput, client, network, block, undefined, undefined, new Set(pendleAssets.filter(a=>a.network===network).map(a=>a.address))).catch(() => ptInput)
          )[0].positions[0].assets;
          const ptRates = new Map(
            ptAssets
              .filter((a) => a.supplyRate?.pendlePt)
              .map((a) => [a.address.toLowerCase(), a.supplyRate!]),
          );
          const income = new Map<string, Promise<IntrinsicRate | undefined>>();
          function incomeFor(address: string) {
            if (!income.has(address))
              income.set(
                address,
                (async () =>
                  address === LIDO_WSTETH[network]?.toLowerCase()
                    ? await lido()
                    : network === 'bsc' && address === SLISBNB
                      ? await slis()
                      : await intrinsic(network, address))().catch(
                  () => undefined,
                ),
              );
            return income.get(address)!;
          }
          const vaultUsd = (raw: string, token: string) => {
            const price = prices.get(token), decimals = metadata.get(token)?.decimals;
            return price === undefined || typeof decimals !== 'number' ? null : Number(formatUnits(BigInt(raw), decimals)) * price;
          };
          const enriched = await Promise.all(
            distinct.map(async (row) => {
              const supplyAsset = {
                  ...metadata.get(row.marketTokens!.supplied.toLowerCase())!
                    .asset,
                },
                borrowAsset = row.marketTokens!.borrowed
                  ? {
                      ...metadata.get(row.marketTokens!.borrowed.toLowerCase())!
                        .asset,
                    }
                  : null;
              const interestBearing =
                configuredSavingsGroup(network, supplyAsset.address) !== undefined ||
                supplyAsset.address === LIDO_WSTETH[network]?.toLowerCase() ||
                (network === 'bsc' && supplyAsset.address === SLISBNB);
              const quote = interestBearing
                ? await incomeFor(supplyAsset.address)
                : undefined;
              const registeredPt = ptFor(supplyAsset.address), ptRate = ptRates.get(supplyAsset.address);
              const nowMs=(options.now ?? Date.now)(), updatedMs=Date.parse(ptRate?.pendlePt?.updatedAt ?? ''), matchedExpiry=registeredPt && ptRate?.pendlePt?.expiry===Date.parse(registeredPt.expiry)/1000;
              const activePtRate = matchedExpiry && Date.parse(registeredPt!.expiry)>nowMs && Number.isFinite(updatedMs) && updatedMs<=nowMs+300000 && nowMs-updatedMs<=1800000 && typeof ptRate?.apr==='number' && Number.isFinite(ptRate.apr) && ptRate.apr>-1 ? ptRate.apr : matchedExpiry && Date.parse(registeredPt!.expiry)<=nowMs && ptRate?.apr===0 ? 0 : null;
              const intrinsicQuote: IntrinsicRate | undefined = registeredPt ? { apr:activePtRate,...(activePtRate!==null&&ptRate?.impliedApy!==undefined?{impliedApy:ptRate.impliedApy}:{}),estimated:true,note:ptRate?.note ?? 'Current verified Pendle Implied APY is unavailable.', verifiedAt:new Date((options.now ?? Date.now)()).toISOString(), pendlePt:ptRate?.pendlePt, source:{chain:networkNames[network],oracle:ptRate?.pendlePt?.marketAddress ?? '',kind:'pendle',label:'Pendle PT Implied APY as a simple yearly rate',blockNumber:String(block)} } : quote;
              const extra = registeredPt ? activePtRate : interestBearing ? (quote?.apr ?? null) : 0;
              const price = row.liquidity
                ? prices.get(row.liquidity.token.toLowerCase())
                : undefined;
              const liquidityUsd =
                row.liquidity && price !== undefined
                  ? row.liquidity.amount * price
                  : null;
              return {
                ...row,
                ...(row.protocol === 'Aave v3'
                  ? {
                      url: `https://app.aave.com/?marketName=${{ ethereum: 'proto_mainnet_v3', plasma: 'proto_plasma_v3', arbitrum: 'proto_arbitrum_v3', base: 'proto_base_v3', bsc: 'proto_bnb_v3', arc: '', monad: 'proto_monad_v3', avalanche: 'proto_avalanche_v3', hyperevm: '', robinhood: '', polygon: 'proto_polygon_v3', optimism: 'proto_optimism_v3' }[network]}`,
                    }
                  : {}),
                ...(row.protocol === 'Compound'
                  ? {
                      url: `https://app.compound.xyz/markets/${(networks[network].compoundMarkets.find((m) => m.address.toLowerCase() === row.market.toLowerCase())?.label.replace(/ market$/, '') ?? borrowAsset?.name ?? supplyAsset.name).toLowerCase()}-${network}`,
                    }
                  : {}),
                ...(row.protocol === 'Aave Horizon'
                  ? { url: 'https://app.aave.com/?marketName=proto_horizon_v3' }
                  : {}),
                supplyAsset: { ...supplyAsset, intrinsicApr: extra, ...(intrinsicQuote ? { intrinsicRate: intrinsicQuote } : {}) },
                borrowAsset,
                ...(row.requiredTokens
                  ? {
                      requiredSupplyAssets: row.requiredTokens.supplied.map(
                        (a) => metadata.get(a.toLowerCase())!.asset,
                      ),
                      requiredBorrowAssets: row.requiredTokens.borrowed.map(
                        (a) => metadata.get(a.toLowerCase())!.asset,
                      ),
                    }
                  : {}),
                supplyRateNote:
                  ptRates.get(supplyAsset.address)?.note ?? intrinsicQuote?.note,
                totalSupplyApr: registeredPt ? (extra === null ? null : row.supplyApr + extra) : ptRates.has(supplyAsset.address)
                  ? ptRates.get(supplyAsset.address)!.apr
                  : extra === null
                    ? null
                    : row.supplyApr + extra,
                liquidityUsd:
                  liquidityUsd !== null && Number.isFinite(liquidityUsd)
                    ? liquidityUsd
                    : null,
                ...(row.vaultAssets ? { vaultUsd: vaultUsd(row.vaultAssets, row.marketTokens!.supplied.toLowerCase()) } : {}),
              } satisfies DiscoveryMarket;
            }),
          );
          const configured = await modes(enriched, client, network, block);
          coverage.push(...configured.coverage);
          messages.push(...configured.messages);
          const rewarded = await merkl(
            configured.markets,
            client,
            network,
          );
          coverage.push(...rewarded.coverage);
          messages.push(...rewarded.messages);
          return rewarded.markets;
        } catch {
          for (const id of marketProtocolIds(network))
            coverage.push({
              protocol: sources[id]?.name ?? id,
              network,
              status: 'error',
              message:
                'Network provider unavailable; these markets remain unchecked.',
            });
          return [];
        }
      }),
    );
    if (!networkOrder.some((n) => discoveryTargets(query, n, pendleAssets, scope).length))
      messages.push(
        'The selected assets have no matching deployments on the supported chains.',
      );
    if (dangerous)
      messages.push(
        `${dangerous} ${dangerous === 1 ? 'market was' : 'markets were'} left out because lent money could be lost there: full with nothing to withdraw, a rate above ${lendingLimits.highestSupplyAprPercent}% a year, or loans without enough collateral. Whether the collateral of the others can be sold is not tested here.`,
      );
    return {
      query,
      checkedAt: new Date().toISOString(),
      markets: results.flat(),
      coverage,
      messages: [...new Set(messages)],
    };
  };
}
export const discoverMarkets = createMarketDiscovery();
/** Several assets per side: `[]` means Any asset. The legacy single form (`"ID"` or `null`) is still accepted. */
export interface DiscoveryListQuery {
  supply: string[];
  borrow: string[];
}
export const MAX_DISCOVERY_ASSETS: number = parameters.marketSearch.mostCoins;
export function parseDiscoveryListQuery(
  value: unknown,
  validate: (query: DiscoveryQuery) => void,
): DiscoveryListQuery {
  const invalid = () => Error('Choose configured Supply assets and Borrow assets, or Any asset.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const keys = Object.keys(value);
  if (keys.length !== 2 || keys.some((k) => k !== 'supply' && k !== 'borrow')) throw invalid();
  const list = (v: unknown): string[] => {
    if (v === null) return [];
    if (typeof v === 'string') return [v];
    if (!Array.isArray(v) || v.length > MAX_DISCOVERY_ASSETS || v.some((id) => typeof id !== 'string') || new Set(v).size !== v.length) throw invalid();
    return [...(v as string[])].sort();
  };
  const q = value as Record<string, unknown>,
    supply = list(q.supply),
    borrow = list(q.borrow);
  for (const id of supply) validate({ supply: id, borrow: null });
  for (const id of borrow) validate({ supply: null, borrow: id });
  return { supply, borrow };
}
/** The shared discovery run: one chosen asset narrows the reads; several leave the side open and are filtered afterwards. */
export function singleDiscoveryQuery(query: DiscoveryListQuery): DiscoveryQuery {
  return {
    supply: query.supply.length === 1 ? query.supply[0] : null,
    borrow: query.borrow.length === 1 ? query.borrow[0] : null,
  };
}
/** Keep markets whose supplied contract is one of the chosen supply assets and whose borrowed contract is one of the chosen borrow assets, per network. */
export function filterDiscoveryList(
  markets: DiscoveryMarket[],
  query: DiscoveryListQuery,
  pendleAssets: PendlePtStrategyAsset[] = [],
): DiscoveryMarket[] {
  const contracts = (ids: string[]) =>
    new Set(
      ids.flatMap((id) => {
        const pt = pendleAssets.filter((a) => a.id === id);
        if (pt.length) return pt.map((a) => `${a.network}:${a.address.toLowerCase()}`);
        const addresses = configuredTokenRegistry[id]?.addresses ?? {};
        return Object.entries(addresses).flatMap(([network, address]) =>
          typeof address === 'string' ? [`${network}:${address.toLowerCase()}`] : [],
        );
      }),
    );
  const supply = query.supply.length > 1 ? contracts(query.supply) : null,
    borrow = query.borrow.length > 1 ? contracts(query.borrow) : null;
  return markets.filter(
    (m) =>
      (!supply || supply.has(`${m.network}:${m.supplyAsset.address.toLowerCase()}`)) &&
      (!borrow || (!!m.borrowAsset && borrow.has(`${m.network}:${m.borrowAsset.address.toLowerCase()}`))),
  );
}
/** Most narrowed discovery runs for one list search; each run is bounded by the readers' own time limits. */
export const MAX_NARROWED_DISCOVERY_RUNS: number = parameters.marketSearch.separateSearches;
/**
 * The discovery runs for a list search. One open "Any asset" run for several chosen assets scans every configured
 * token, hits the readers' time limits and can return no markets for assets that the narrowed search finds, so each
 * chosen asset (or chosen pair) gets its own narrowed run. Too many choices narrow by one side only, or fall back to
 * the open run; `filterDiscoveryList` keeps only the chosen assets afterwards.
 */
export function discoveryRunQueries(query: DiscoveryListQuery): DiscoveryQuery[] {
  const side = (ids: string[]) => (ids.length ? ids : [null]);
  const pairs = side(query.supply).flatMap((supply) => side(query.borrow).map((borrow) => ({ supply, borrow })));
  if (pairs.length <= MAX_NARROWED_DISCOVERY_RUNS) return pairs;
  if (query.supply.length && query.supply.length <= MAX_NARROWED_DISCOVERY_RUNS)
    return query.supply.map((supply) => ({ supply, borrow: null }));
  if (query.borrow.length && query.borrow.length <= MAX_NARROWED_DISCOVERY_RUNS)
    return query.borrow.map((borrow) => ({ supply: null, borrow }));
  return [singleDiscoveryQuery(query)];
}
const COVERAGE_RANK = { ok: 0, unsupported: 1, partial: 2, error: 3 } as const;
/** Combine narrowed runs: markets once each, one coverage line per protocol and network with the least complete status. */
export function mergeDiscoveryResults(query: DiscoveryListQuery, results: DiscoveryResult[]): DiscoveryResult {
  if (results.length === 1) return results[0];
  const markets = new Map<string, DiscoveryMarket>();
  for (const market of results.flatMap((r) => r.markets)) {
    const key = JSON.stringify([market.protocol, market.network, market.market, market.route ?? null, market.label, market.borrowingMode?.id ?? null, market.supplyAsset.address.toLowerCase(), market.borrowAsset?.address.toLowerCase() ?? null]);
    if (!markets.has(key)) markets.set(key, market);
  }
  const coverage = new Map<string, DiscoveryResult['coverage'][number] & { messages: string[] }>();
  for (const entry of results.flatMap((r) => r.coverage)) {
    const key = `${entry.protocol}\u0000${entry.network}`,
      seen = coverage.get(key);
    if (!seen) { coverage.set(key, { ...entry, messages: entry.message ? [entry.message] : [] }); continue; }
    if (COVERAGE_RANK[entry.status] > COVERAGE_RANK[seen.status]) seen.status = entry.status;
    if (entry.message && !seen.messages.includes(entry.message)) seen.messages.push(entry.message);
  }
  return {
    query: singleDiscoveryQuery(query),
    checkedAt: results.map((r) => r.checkedAt).sort().at(-1)!,
    markets: [...markets.values()],
    coverage: [...coverage.values()].map(({ messages, ...entry }) => ({ ...entry, message: messages.length ? messages.join(' ') : undefined })),
    messages: [...new Set(results.flatMap((r) => r.messages))],
  };
}
