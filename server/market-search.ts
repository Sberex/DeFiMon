import parameters from '../config/config.json' with { type: 'json' };
import { zeroAddress } from 'viem';
import { readLidoLendMarkets } from './market-lido-lend.js';
import { readCurveMarkets } from './market-curve-llamalend.js';
import { CURVE_FACTORIES, CURVE_NAME, curveCoverage } from './deployments/curve-llamalend.js';
import { readListaMarkets } from './market-lista.js';
import { readSparkMarkets } from './market-spark.js';
import type { ComparisonTarget, MarketSearch } from '../src/market-comparison.js';
import type { LeftOutMarket } from '../src/lending-quality.js';
import { networkOrder } from '../src/networks.js';
import type { NetworkId } from '../src/types.js';
import { resolveTokenMatches } from './token-discovery.js';
import { networks, marketProtocolIds } from './networks.js';
import { makeClient, type ChainClient } from './rpc.js';
import { createLendingCheck } from './lending-check.js';
import { marketsWithRewards } from './market-merkl.js';
import { monthRates } from './month-rates.js';
import { withDeposits, withMonths, type FoundMarket } from './rate-facts.js';
import { listaDeployments } from './deployments/lista.js';
import { HYPERLEND } from './deployments/hyperlend.js';
import { ctokenLenders } from './deployments/ctoken-lenders.js';
import { createCTokenMarketReader } from './market-ctokens.js';
import { createAaveMarketReader, expandTargets, readAaveMarkets, readCompoundMarkets, type Reader } from './market-readers.js';
import { readEulerMarkets } from './market-euler.js';
import { readV4Markets } from './market-v4.js';
import { readFluidMarkets } from './market-fluid.js';
import { readMorphoMarkets } from './market-morpho.js';
export const marketReaders: Record<string, { name: string; read: Reader }> = {
 'lido-lend': { name: 'Lido Lend', read: readLidoLendMarkets },
 'curve-llamalend': { name: CURVE_NAME, read: readCurveMarkets },
 'aave-v3': { name: 'Aave v3', read: readAaveMarkets }, 'aave-v4': { name: 'Aave v4', read: readV4Markets },
 spark: { name: 'Spark', read: readSparkMarkets }, hyperlend: { name: 'HyperLend', read: createAaveMarketReader(() => HYPERLEND.provider, 'HyperLend', true, HYPERLEND.label) }, lista: { name: 'Lista DAO', read: readListaMarkets },
 euler: { name: 'Euler', read: readEulerMarkets },
 ...Object.fromEntries(ctokenLenders.map(l => [l.protocol, { name: l.name, read: createCTokenMarketReader(l.protocol) }])),
 compound: { name: 'Compound', read: readCompoundMarkets }, morpho: { name: 'Morpho', read: readMorphoMarkets }, fluid: { name: 'Fluid', read: readFluidMarkets },
};
const lendingCheck = createLendingCheck();
/** A search for a common coin leaves out more than a thousand tiny markets. The page needs only those that would have stood on top. */
const MOST_LEFT_OUT = parameters.marketSearch.mostLeftOut;
function highestRates(leftOut: LeftOutMarket[]): LeftOutMarket[] {
  const counts = new Map<string, number>();
  return [...leftOut].sort((a, b) => b.supplyApr - a.supplyApr).filter(m => { const n = (counts.get(m.targetId) ?? 0) + 1; counts.set(m.targetId, n); return n <= MOST_LEFT_OUT; });
}
export async function searchMarkets(targets: ComparisonTarget[], clientFor: (network: NetworkId) => ChainClient = makeClient, sources = marketReaders, discover = resolveTokenMatches, check: ReturnType<typeof createLendingCheck> = lendingCheck, averages: Pick<typeof monthRates, 'many' | 'prepare'> = monthRates, rewards = marketsWithRewards): Promise<MarketSearch> {
  // The same coin on other networks is only looked up for targets that may leave their own.
  const tokenMatches = await discover(targets.filter(t => !t.ownNetworkOnly));
  const results = await Promise.all(networkOrder.map(async network => {
    const coverage: MarketSearch['coverage'] = [], found: FoundMarket[] = [], leftOut: NonNullable<MarketSearch['leftOut']> = [];
    const expanded = expandTargets(targets, network, tokenMatches.matches);
    if (!expanded.length) return { network, coverage, found, leftOut };
    if (sources['curve-llamalend'] && !CURVE_FACTORIES[network].length) coverage.push({ protocol: CURVE_NAME, network, status: 'unsupported', message: curveCoverage(network) });
    try {
      const client = clientFor(network);
      const [chain, block] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
      if (chain !== networks[network].id) throw new Error('Wrong network');
      averages.prepare(network);
      await Promise.all(marketProtocolIds(network).map(async id => {
        const source = sources[id] ?? { name: id, read: async () => { throw new Error('Reader unavailable'); } }; const warnings = new Set<string>();
        try {
          const rows = await source.read(client, network, block, expanded, message => warnings.add(message));
          const core = (id === 'lista' ? listaDeployments[network]?.core : networks[network].morphoBlue) ?? zeroAddress;
          const safe = await check(client, network, block, core, withDeposits(rows.filter(row => Number.isFinite(row.supplyApr) && (row.borrowApr === null || Number.isFinite(row.borrowApr))), expanded));
          found.push(...safe.kept); leftOut.push(...safe.leftOut);
          coverage.push({ protocol: source.name, network, status: warnings.size ? 'partial' : 'ok', message: warnings.size ? [...warnings].join(' ') : undefined });
        } catch { coverage.push({ protocol: source.name, network, status: 'error', message: 'Market search could not reach or verify this source. More alternatives may exist.' }); }
      }));
      const rewarded = await rewards(found.splice(0), m => m.marketTokens ?? {}, client, network);
      // The pair served only to find the rewards. The page knows the coins it asked for.
      found.push(...rewarded.markets.map(({ marketTokens, ...m }) => m));
      coverage.push(...rewarded.coverage.filter(c => c.status !== 'ok'));
    } catch {
      marketProtocolIds(network).forEach(id => coverage.push({ protocol: sources[id]?.name ?? id, network, status: 'error', message: 'Network provider unavailable. These markets were not searched.' }));
    }
    return { network, coverage, found, leftOut };
  }));
  // Once for each network and only now, when the providers have no other requests of this search left to answer.
  const all = (await Promise.all(results.map(r => withMonths(r.network, r.found, averages)))).flat(), leftOut = results.flatMap(r => r.leftOut);
  const sparkMarkets = new Set(all.filter(a => a.protocol === 'Spark').map(a => `${a.targetId}:${a.network}:${a.market.toLowerCase()}`));
  return { tokenDiscovery: tokenMatches.reports, targetIds: targets.map(t => t.id), checkedAt: new Date().toISOString(), alternatives: all.filter(a => a.protocol !== 'Morpho' || !sparkMarkets.has(`${a.targetId}:${a.network}:${a.market.toLowerCase()}`)), ...(leftOut.length ? { leftOut: highestRates(leftOut) } : {}), coverage: results.flatMap(r => r.coverage) };
}
