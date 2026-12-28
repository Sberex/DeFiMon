import { applyPeggedRisk } from './risk.js';
import { withOutlook } from './risk-outlook.js';
import { marketPrices } from './market-prices.js';
import { readLidoLend } from './adapters/lido-lend.js';
import { LIDO_LEND_COVERAGE } from './deployments/lido-lend.js';
import { applyProtocolUsdPrices, applyWalletUsdPrices, sameAsLenders } from './usd-valuation.js';
import type { MorphoDiscovery } from './morpho-discovery.js';
import { stableVaults } from './deployments/stable-vaults.js';
import { readStableVault } from './adapters/stable-vaults.js';
import { readEthena } from './adapters/ethena.js';
import { ETHENA_COVERAGE } from './deployments/ethena.js';
import { readSky } from './adapters/sky.js';
import { SKY_COVERAGE } from './deployments/sky.js';
import { readRysk, supportsRysk, unavailableRysk } from './rysk/reader.js';
import { readUniswap, unavailableUniswap } from './uniswap/reader.js';
import type { UniswapResult } from '../src/uniswap.js';
import { readLiquidity, unavailableLiquidity } from './liquidity/reader.js';
import { readYieldbasis, unavailableYieldbasis } from './liquidity/yieldbasis.js';
import { readShares, unavailableShares } from './shares/reader.js';
import type { PoolResult } from '../src/pools.js';
import type { HyperliquidResult } from '../src/hyperliquid.js';
import type { TradingDays } from '../src/bad-day.js';
import type { ExchangeResult } from '../src/exchanges.js';
import { unavailableHyperliquid } from './hyperliquid/reader.js';
import { countSharesOnce } from './exchanges/count-once.js';
import { aaveV4Deployment } from './deployments/aave-v4.js';
import { readCurveLlamalend } from './adapters/curve-llamalend.js';
import { CURVE_NAME, curveCoverage } from './deployments/curve-llamalend.js';
import { readLista } from './adapters/lista.js';
import { LISTA_COVERAGE } from './deployments/lista.js';
import { readSpark, deduplicateSparkPositions } from './adapters/spark.js';
import { readHyperLend } from './adapters/hyperlend.js';
import { readCooler } from './adapters/cooler.js';
import { readCurvance } from './adapters/curvance.js';
import { readDolomite } from './adapters/dolomite.js';
import { COOLER_COVERAGE, COOLER_NAME } from './deployments/cooler.js';
import { CURVANCE_COVERAGE, CURVANCE_NAME } from './deployments/curvance.js';
import { DOLOMITE_COVERAGE, DOLOMITE_NAME } from './deployments/dolomite.js';
import { readMidnight } from './adapters/midnight.js';
import { MIDNIGHT_COVERAGE, MIDNIGHT_NAME } from './deployments/midnight.js';
import { HYPERLEND_COVERAGE } from './deployments/hyperlend.js';
import { sparkCoverage } from './deployments/spark.js';
import { MorphoDiscoveryUnavailable } from './morpho-errors.js';
import { getAddress, type Address } from 'viem';
import type {
  ExtraTokens,
  NetworkId,
  Portfolio,
  ProtocolResult,
  WalletBalances,
} from '../src/types.js';
import { merklList, withMerkl, withShareProgrammes } from './merkl-list.js';
import { addPoolFacts } from './merkl-pools.js';
import { applyWalletInterest } from './wallet-interest.js';
import { applySlisBnbRates } from './slisbnb-rates.js';
import { applyLidoRates } from './lido-rates.js';
import { applyPtCollateralRates } from './pendle-collateral.js';
import { pendleRegistry, registryTokenReferences, identifyPendleContract } from './pendle-registry.js';
import { discoverPendleAssets } from './pendle-registry-discovery.js';
import { mergePendleWallet, unavailablePendle, triggerPendleRegistryRefresh } from './pendle.js';
import { readPendleHoldings as readPendle } from './pendle-lp.js';
import { readWallet, unavailableWallet } from './wallet.js';
import { networkOrder, combinedNetworkName, hasNativePendle } from '../src/networks.js';
import { networks } from './networks.js';
import { applyIntrinsicRates } from './intrinsic-rates.js';
import { readPools, withPools } from './position-pools.js';
import { makeClient, type ChainClient } from './rpc.js';
import { readEuler } from './adapters/euler.js';
import { EULER_COVERAGE } from './euler.js';
import { readAaveV3Markets } from './adapters/aave-markets.js';
import { readAaveV4 } from './adapters/aave-v4.js';
import { readCompound } from './adapters/compound.js';
import { readCTokenLender } from './adapters/ctokens.js';
import { ctokenCoverage, ctokenLenders } from './deployments/ctoken-lenders.js';
import { readFluid, FLUID_COVERAGE } from './adapters/fluid.js';
import { readMorpho, MORPHO_COVERAGE } from './adapters/morpho.js';
export async function isolateProtocol(
  id: string,
  name: string,
  coverage: string,
  run: () => Promise<ProtocolResult>,
  failureMessage = 'Could not read this protocol. Its balances are unknown. Check Ethereum provider access and try again.',
): Promise<ProtocolResult> {
  try {
    return await run();
  } catch (error) {
    // Never send raw RPC errors: they can contain the server's provider URL / API key.
    return {
      id,
      name,
      coverage,
      status: 'error',
      message:
        id === 'morpho' && error instanceof MorphoDiscoveryUnavailable
          ? error.publicMessage
          : failureMessage,
      positions: [],
    };
  }
}
export async function getPortfolio(
  wallet: Address,
  network: NetworkId = 'ethereum',
  extraTokens: ExtraTokens = {},
  options: { client?: ChainClient; morphoDiscovery?: (client: ChainClient, wallet: Address, block: bigint, network: NetworkId) => Promise<MorphoDiscovery>;
    /** Position-only reading for the alert monitor: only these lending protocols, without Uniswap, Pendle or wallet tokens.
     * A full wallet check sends ~3 MB of RPC requests from the API (Render bills them as outbound bandwidth). */
    protocols?: readonly string[];
    /** With `protocols`: also how the rate of each loan moves with its pool. The alert monitor doesn't need it. */
    pools?: boolean;
    /** Stops every network request of this reading. What was not read yet is reported as not checked. */
    signal?: AbortSignal } = {},
): Promise<Portfolio> {
  const only = options.protocols;
  if (!only) void triggerPendleRegistryRefresh().catch(() => {});
  const address = getAddress(wallet);
  const deployment = networks[network];
  const client = options.client ?? makeClient(network, undefined, options.signal);
  const [chainId, blockNumber] = await Promise.all([
    client.getChainId(),
    client.getBlockNumber(),
  ]);
  if (chainId !== deployment.id)
    throw new Error(
      `The configured provider is not ${deployment.name} mainnet.`,
    );
  // Shared by every wallet and kept for some minutes, so it seldom costs a request.
  const rewardList = merklList.lookup(network, client);
  const failure = `Could not read this protocol on ${deployment.name}. Its balances are unknown. Check the ${deployment.name} provider connection and try again.`;
  const readers: Record<string, () => Promise<ProtocolResult>> = {
    'lido-lend': () => isolateProtocol('lido-lend', 'Lido Lend', LIDO_LEND_COVERAGE, () => readLidoLend(client, address, blockNumber, network), failure),
    'curve-llamalend': () =>
      isolateProtocol(
        'curve-llamalend',
        CURVE_NAME,
        curveCoverage(network),
        () => readCurveLlamalend(client, address, blockNumber, network),
        failure,
      ),
    lista: () =>
      isolateProtocol(
        'lista',
        'Lista DAO',
        LISTA_COVERAGE,
        () => readLista(client, address, blockNumber, network),
        failure,
      ),
    'aave-v3': () =>
      isolateProtocol(
        'aave-v3',
        'Aave v3',
        `${deployment.name} main market${network === 'ethereum' ? ' and Aave Horizon' : ''}`,
        () => readAaveV3Markets(client, address, blockNumber, network),
        failure,
      ),
    ...Object.fromEntries(ctokenLenders.filter(l => l.network === network).map(l => [l.protocol, () => isolateProtocol(l.protocol, l.name, ctokenCoverage(l), () => readCTokenLender(client, address, blockNumber, network, l.protocol), failure)])),
    midnight: () => isolateProtocol('midnight', MIDNIGHT_NAME, MIDNIGHT_COVERAGE, () => readMidnight(client, address, blockNumber, network), `Morpho’s list of fixed-rate positions is unavailable on ${deployment.name}. Its balances are unknown.`),
    curvance: () => isolateProtocol('curvance', CURVANCE_NAME, CURVANCE_COVERAGE, () => readCurvance(client, address, blockNumber, network), failure),
    dolomite: () => isolateProtocol('dolomite', DOLOMITE_NAME, DOLOMITE_COVERAGE, () => readDolomite(client, address, blockNumber, network), failure),
    cooler: () => isolateProtocol('cooler', COOLER_NAME, COOLER_COVERAGE, () => readCooler(client, address, blockNumber, network), failure),
    hyperlend: () => isolateProtocol('hyperlend', 'HyperLend', HYPERLEND_COVERAGE, () => readHyperLend(client, address, blockNumber, network), failure),
    ...Object.fromEntries((Object.keys(stableVaults) as (keyof typeof stableVaults)[]).map(id => [
      id, () => isolateProtocol(id, stableVaults[id].name, stableVaults[id].coverage, () => readStableVault(client, address, blockNumber, id), failure),
    ])),
    ethena: () => isolateProtocol('ethena', 'Ethena', ETHENA_COVERAGE, () => readEthena(client, address, blockNumber, network), failure),
    sky: () => isolateProtocol('sky', 'Sky', SKY_COVERAGE, () => readSky(client, address, blockNumber, network), failure),
    spark: () =>
      isolateProtocol(
        'spark',
        'Spark',
        sparkCoverage(network),
        () => readSpark(client, address, blockNumber, network),
        failure,
      ),
    'aave-v4': () =>
      isolateProtocol(
        'aave-v4',
        'Aave v4',
        aaveV4Deployment(network).coverage,
        () =>
          readAaveV4(client, address, blockNumber, aaveV4Deployment(network)),
        failure,
      ),
    morpho: () =>
      isolateProtocol(
        'morpho',
        'Morpho',
        MORPHO_COVERAGE.replace('Ethereum', deployment.name),
        () => readMorpho(client, address, blockNumber, options.morphoDiscovery ? () => options.morphoDiscovery!(client, address, blockNumber, network) : undefined, network),
        `Morpho lookup is unavailable on ${deployment.name}. Check access to api.morpho.org and this network’s provider. Its balances are unknown.`,
      ),
    compound: () =>
      isolateProtocol(
        'compound',
        'Compound',
        `${deployment.name} Compound v3 markets`,
        () => readCompound(client, address, blockNumber, network),
        failure,
      ),
    euler: () =>
      isolateProtocol(
        'euler',
        'Euler',
        EULER_COVERAGE,
        () => readEuler(client, address, blockNumber, network),
        failure,
      ),
    fluid: () =>
      isolateProtocol(
        'fluid',
        'Fluid',
        FLUID_COVERAGE.replace('Ethereum', deployment.name),
        () => readFluid(client, address, blockNumber, network),
        failure,
      ),
  };
  const [protocolResults, initialPendle, uniswap, exchanges, yieldbasis, shares] = await Promise.all([
    Promise.all(deployment.protocolIds.filter(id => !only || only.includes(id)).map((id) => readers[id]())),
    only || !hasNativePendle(network)
      ? Promise.resolve(null)
      : readPendle(client, address, blockNumber, network),
    only ? Promise.resolve([] as UniswapResult[]) : readUniswap(client, address, blockNumber, network).catch(() => unavailableUniswap(network)),
    only ? Promise.resolve([] as PoolResult[]) : readLiquidity(client, address, blockNumber, network).catch(() => unavailableLiquidity(network)),
    only ? Promise.resolve([] as PoolResult[]) : readYieldbasis(client, address, blockNumber, network).catch(() => unavailableYieldbasis(network)),
    only ? Promise.resolve([] as PoolResult[]) : readShares(client, address, blockNumber, network),
  ]);
  const liquidity = [...exchanges, ...yieldbasis, ...shares];
  // Runs beside everything below, and never fails.
  const poolRewards = rewardList.then(list => addPoolFacts({ address, uniswap, liquidity }, network, client, blockNumber, list));
  // Start the bounded options read after the bulk RPC fan-out drains. Overlap it
  // with rate enrichment and wallet processing at the same pinned block.
  const poolsRead = only && !options.pools ? null : readPools(client, network, blockNumber, protocolResults);
  const optionsRead = !only && supportsRysk(network) ? readRysk(client, address, blockNumber, network) : null;
  const protocolTokens = protocolResults.flatMap(p => p.positions.flatMap(p => p.assets.filter(a => a.supplied > 0 || a.borrowed > 0).map(a => a.address)));
  let discovered = false;
  if(network !== 'arc' && !only) try { discovered = await discoverPendleAssets(client,network,blockNumber,protocolTokens); } catch { /* Registry persistence does not discard wallet balances. */ }
  let classifiedProtocols = protocolResults;
  if(network !== 'arc')try{const file=await pendleRegistry.read();classifiedProtocols=protocolResults.map(p=>({...p,positions:p.positions.map(pos=>({...pos,assets:pos.assets.map(a=>{const ref=identifyPendleContract(file,deployment.id,a.address);return ref?{...a,pendleReference:ref}:a;})}))}));}catch{/* Keep ordinary protocol metadata. */}
  const intrinsicProtocols = await applyIntrinsicRates(
    deduplicateSparkPositions(classifiedProtocols),
    network,
  );
  const ptProtocols = await applyPtCollateralRates(
    intrinsicProtocols,
    client,
    network,
    blockNumber,
  );
  const ratedProtocols = await applySlisBnbRates(
    await applyLidoRates(ptProtocols, network),
    network,
  );
  const protocols = await applyProtocolUsdPrices(ratedProtocols, network, { client, blockNumber }, undefined, marketPrices);
  if (only) {
    const pools = await poolsRead ?? new Map();
    // The alert monitor goes by the health factor and needs no label.
    const outlooks = async (all: ProtocolResult[]) => options.pools ? withOutlook(all, network) : all;
    let identifyOnly = (_address:string):ReturnType<typeof identifyPendleContract> => undefined;
    if(network !== 'arc')try{const file=await pendleRegistry.read();identifyOnly=address=>identifyPendleContract(file,deployment.id,address);}catch{/* Ordinary protocol results remain available. */}
    return withMerkl({
      uniswap: [],
      wallets: [],
      address,
      chain: deployment.name,
      blockNumber: String(blockNumber),
      updatedAt: new Date().toISOString(),
      protocols: await outlooks(protocols.map(p=>withPools(p,pools)).map(p=>({...p,positions:p.positions.map(pos=>applyPeggedRisk({...pos,assets:pos.assets.map(a=>({...a,...(identifyOnly(a.address)?{pendleReference:identifyOnly(a.address)}:{})}))},network))}))),
    }, network, await rewardList);
  }
  let registryTokens: string[] = [];
  if(network !== 'arc') try {
    const file = await pendleRegistry.read(), marketTokens = new Set(file.markets.filter(m => m.chainId === deployment.id).flatMap(m => [m.pt.address,m.yt.address]));
    registryTokens = [...registryTokenReferences(file,deployment.id).values()].filter(r => r.kind === 'SY' || (r.kind !== 'LP' && !marketTokens.has(r.token.address))).map(r => r.token.address);
  } catch { /* Existing catalogs remain usable. */ }
  const walletBalances = await readWallet(
    client,
    address,
    blockNumber,
    network,
    protocols,
    [...(extraTokens[network] ?? []), ...registryTokens],
    undefined, undefined, [...uniswap, ...liquidity].flatMap(r => r.receiptTokens),
  ).catch(() => unavailableWallet(network));
  if(network !== 'arc') try { discovered = await discoverPendleAssets(client,network,blockNumber,walletBalances.tokens.filter(t => (t.balance ?? 0) > 0).map(t => t.address)) || discovered; } catch { /* Keep verified wallet values. */ }
  const pendle = discovered && hasNativePendle(network) ? await readPendle(client,address,blockNumber,network).catch(() => initialPendle) : initialPendle;
  let identify = (_address:string):ReturnType<typeof identifyPendleContract> => undefined;
  if(network !== 'arc')try{const file=await pendleRegistry.read();identify=address=>identifyPendleContract(file,deployment.id,address);}catch{/* Ordinary protocol results remain available. */}
  const walletResult = await applyWalletInterest(await applyWalletUsdPrices(pendle ? mergePendleWallet(walletBalances,pendle) : walletBalances,network,{ client, blockNumber },sameAsLenders(protocols)),network,protocols);
  const rysk = await optionsRead, pools = await poolsRead ?? new Map();
  return withMerkl({
    uniswap,
    ...(liquidity.length ? { liquidity } : {}),
    ...(rysk ? {rysk:[rysk]} : {}),
    wallets: [{...walletResult,tokens:walletResult.tokens.map(t=>({...t,...(identify(t.address)?{pendleReference:identify(t.address)}:{})}))}],
    address,
    chain: deployment.name,
    blockNumber: String(blockNumber),
    updatedAt: new Date().toISOString(),
    protocols: await withOutlook(protocols.map(p=>withPools(p,pools)).map(p=>({...p,positions:p.positions.map(pos=>applyPeggedRisk({...pos,assets:pos.assets.map(a=>({...a,...(identify(a.address)?{pendleReference:identify(a.address)}:{})}))},network))})),network),
  }, network, await rewardList, await poolRewards);
}

export async function getCombinedPortfolio(
  wallet: Address,
  load: (
    wallet: Address,
    network: NetworkId,
    extraTokens?: ExtraTokens,
  ) => Promise<Portfolio> = getPortfolio,
  extraTokens: ExtraTokens = {},
  /** Exchanges are not networks, so they are read beside them. Left out by the borrower scans. */
  loadHyperliquid?: (wallet: string) => Promise<HyperliquidResult>,
  loadExchanges?: (wallet: string, meanwhile?: Promise<unknown>) => Promise<ExchangeResult[]>,
  /** Adds what the open trades would lose on a bad day, from public prices. */
  loadBadDays?: (hyperliquid?: HyperliquidResult, exchanges?: ExchangeResult[]) => Promise<TradingDays | null>,
): Promise<Portfolio> {
  const address = getAddress(wallet);
  let networksRead = () => {};
  const exchangeRead = loadHyperliquid?.(address).catch(() => unavailableHyperliquid()), othersRead = loadExchanges?.(address, new Promise<void>(resolve => { networksRead = resolve; }));
  othersRead?.catch(() => {});
  // It starts when the exchanges have answered, while the networks are still being read.
  const daysRead = Promise.all([exchangeRead, othersRead]).then(([hyperliquid, others]) => loadBadDays?.(hyperliquid, others) ?? null).catch(() => null);
  const networkIds = networkOrder;
  // Each network pins its own block. One failed provider must not discard the
  // other network or turn unchecked positions into a verified empty balance.
  const results = await Promise.allSettled(
    networkIds.map((network) => load(address, network, extraTokens)),
  );
  networksRead();
  const snapshots: NonNullable<Portfolio['networks']> = [];
  const protocols: ProtocolResult[] = [];
  const wallets: WalletBalances[] = [];
  const rysk: NonNullable<Portfolio['rysk']> = [];
  const uniswap: UniswapResult[] = [], liquidity: PoolResult[] = [];
  const merkl: NonNullable<Portfolio['merkl']> = { networks: [], programmes: [] };
  const readers = [
    ['aave-v3', 'Aave v3'],
    ['aave-v4', 'Aave v4'],
    ['morpho', 'Morpho'],
    ['midnight', MIDNIGHT_NAME],
    ['compound', 'Compound'],
    ['fluid', 'Fluid'],
    ['euler', 'Euler'],
    ['spark', 'Spark'],
    ['hyperlend', 'HyperLend'],
    ...new Map(ctokenLenders.map(l => [l.protocol, l.name])),
    ['cooler', COOLER_NAME],
    ['curvance', CURVANCE_NAME],
    ['dolomite', DOLOMITE_NAME],
    ['lido-lend', 'Lido Lend'],
    ['sky', 'Sky'],
    ['ethena', 'Ethena'],
    ['re-protocol', 'Re Protocol'], ['axis', 'Axis'], ['3jane', '3Jane'],
    ['lista', 'Lista DAO'],
    ['curve-llamalend', CURVE_NAME],
  ];
  results.forEach((result, i) => {
    const network = networkIds[i];
    const chain = networks[network].name;
    if (result.status === 'fulfilled') {
      rysk.push(...(result.value.rysk ?? []));
      uniswap.push(...(result.value.uniswap ?? []));
      liquidity.push(...(result.value.liquidity ?? []));
      wallets.push(...(result.value.wallets ?? []));
      merkl.networks.push(...(result.value.merkl?.networks ?? [])); merkl.programmes.push(...(result.value.merkl?.programmes ?? []));
      if (result.value.merkl?.paid) merkl.paid = [...(merkl.paid ?? []), ...result.value.merkl.paid];
      snapshots.push({
        chain,
        blockNumber: result.value.blockNumber,
        updatedAt: result.value.updatedAt,
        status: 'ok',
      });
      protocols.push(
        ...result.value.protocols.map((protocol) => ({ ...protocol, chain })),
      );
    } else {
      if (supportsRysk(network)) rysk.push(unavailableRysk(network));
      uniswap.push(...unavailableUniswap(network));
      liquidity.push(...unavailableLiquidity(network), ...unavailableYieldbasis(network), ...unavailableShares(network));
      wallets.push(
        !hasNativePendle(network)
          ? unavailableWallet(network)
          : mergePendleWallet(
              unavailableWallet(network),
              unavailablePendle(network),
            ),
      );
      const message = `${chain} connection unavailable. Its balances and risk are unknown. Check the ${chain} provider connection and refresh.`;
      snapshots.push({
        chain,
        blockNumber: null,
        updatedAt: new Date().toISOString(),
        status: 'error',
        message,
      });
      for (const [id, name] of readers) {
        if (!networks[network].protocolIds.includes(id)) continue;
        protocols.push({
          id,
          name,
          chain,
          coverage: `${chain} · supported markets could not be checked`,
          status: 'error',
          message,
          positions: [],
        });
      }
    }
  });
  const order = readers.map(([id]) => id);
  protocols.sort(
    (a, b) =>
      order.indexOf(a.id) - order.indexOf(b.id) ||
      networkIds.findIndex((id) => networks[id].name === a.chain) -
        networkIds.findIndex((id) => networks[id].name === b.chain),
  );
  const hyperliquid = await exchangeRead, exchanges = await othersRead, tradingDays = await daysRead;
  return withShareProgrammes({
    address,
    chain: combinedNetworkName,
    blockNumber: null,
    updatedAt: new Date().toISOString(),
    networks: snapshots,
    ...(rysk.length ? {rysk} : {}),
    ...(hyperliquid ? {hyperliquid} : {}),
    ...(exchanges?.length ? {exchanges} : {}),
    ...(tradingDays ? {tradingDays} : {}),
    ...(uniswap.length ? {uniswap} : {}),
    ...(liquidity.length ? {liquidity} : {}),
    ...(merkl.networks.length ? { merkl } : {}),
    protocols,
    wallets: countSharesOnce(wallets, exchanges),
  });
}
