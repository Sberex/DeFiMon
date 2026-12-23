import 'dotenv/config';
import { writeFile, rename } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { networkOrder, networkNames } from '../src/networks.js';
import { networks } from '../server/networks.js';
import { MORPHO_API, morphoApi } from '../server/morpho-api.js';
import { discoverMissingCollateral } from './discover-morpho-missing-collateral.js';
import type { NetworkId } from '../src/types.js';
export const nonEthereumNetworks = () => networkOrder.filter(network => network !== 'ethereum');
export async function discoverNonEthereumCollateral() {
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
  const scanStartedAt = new Date().toISOString(), configBytes = execFileSync('git', ['show', 'origin/main:config/token-matches.json'], { maxBuffer: 2 ** 26 });
  const configRevision = execFileSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8' }).trim(), configSha256 = createHash('sha256').update(configBytes).digest('hex');
  const coverage: any[] = [], reports: any[] = [];
  async function scan(network: NetworkId) {
    const chain = networkNames[network], chainId = networks[network].id;
    try {
      const catalogUrl = `${MORPHO_API}/v0/blue/markets?chain_id=${chainId}`, api = morphoApi();
      // An unindexed chain also answers with an empty list, so the list of supported chains decides.
      const indexed = await api.requireChain(chainId).then(() => true, async () => { await api.requireChain(1); return false; });
      const first = await api.list('/v0/blue/markets', { chain_id: chainId, limit: 100 }, { maxPages: 1 });
      if (!indexed && first.rows.length) throw Error('Markets were returned for a chain that Morpho does not list as supported');
      if (!indexed) {
        coverage.push({ network, chain, chainId, status: 'unsupportedByMorphoIndex', enabledMorphoReader: networks[network].protocolIds.includes('morpho'), morphoBlue: networks[network].morphoBlue ?? null, indexedMarketsScanned: null, reason: `Morpho's public API does not list chainId ${chainId}. No complete market catalog is available through this source; no zero-market or no-holdings assertion is made.` });
        console.log(chain, 'unsupported by public Morpho index'); return;
      }
      if (!first.rows.length && networks[network].morphoBlue) {
        coverage.push({ network, chain, chainId, status: 'checkedEmptyRestCatalog', enabledMorphoReader: networks[network].protocolIds.includes('morpho'), morphoBlue: networks[network].morphoBlue, catalogUrl, checkedAt: new Date().toISOString(), indexedMarketsScanned: 0, fullPaginationVerified: true, reason: 'The public index supports this chain and returned an empty complete catalog. This describes indexed markets only; it is not proof that no unindexed on-chain markets exist.' });
        console.log(chain, 'catalog checked: zero indexed markets'); return;
      }
      if (!networks[network].morphoBlue) {
        coverage.push({ network, chain, chainId, status: 'noConfiguredMorphoDeployment', indexedMarketsScanned: null, reason: 'No chain-specific Morpho core is configured; another chain’s contract is never substituted.' }); return;
      }
      const report = await discoverMissingCollateral(network, { writeReport: false });
      if (report.sources.configSha256 !== configSha256 || report.sources.configRevision !== configRevision) throw Error('Source config changed during the scan');
      reports.push(report);
      coverage.push({ network, chain, chainId, status: 'checked', sources: report.sources, summary: report.summary });
    } catch {
      coverage.push({ network, chain, chainId, status: 'failed', indexedMarketsScanned: null, reason: 'The market catalog or pinned on-chain verification could not be completed. This chain is not represented as an empty or complete result.' });
      console.log(chain, 'scan could not be completed; coverage remains incomplete');
    }
  }
  // Chains are independent; limit concurrency to two to respect public index/RPC budgets.
  const requested = nonEthereumNetworks();
  for (let start = 0; start < requested.length; start += 2) await Promise.all(requested.slice(start, start + 2).map(scan));
  coverage.sort((a, b) => requested.indexOf(a.network) - requested.indexOf(b.network));
  reports.sort((a, b) => requested.indexOf(a.network) - requested.indexOf(b.network));
  const assets = reports.flatMap(r => r.assets), unknown = reports.flatMap(r => r.marketsWithUnknownUsdLiquidity.map((m: any) => ({ network: r.network, chain: r.chain, chainId: r.chainId, ...m })));
  const required = requested.filter(n => networks[n].protocolIds.includes('morpho'));
  const sum = (key: string) => reports.reduce((s, r) => s + r.summary[key], 0);
  const report = { schemaVersion: 1, generatedAt: new Date().toISOString(), scanStartedAt, scope: 'All Morpho Blue markets returned by the public index on DeFiMon portfolio-supported chains other than Ethereum, without listed/active/asset filters. Per-chain exclusions and failures are explicit; vaults are outside this collateralized-market scan.', sources: { markets: `${MORPHO_API}/v0/blue/markets`, config: 'https://github.com/Sberex/DeFiMon/blob/main/config/token-matches.json', configRevision, configSha256 }, criteria: { availableLiquidityUsdGreaterThan: 1000, configComparison: 'Exact contract address on its own chain, case-insensitive, across every token category. A contract configured only on another chain is still absent on this chain.', availableLiquidityDefinition: 'Pinned on-chain loan-token totalSupplyAssets minus totalBorrowAssets, valued using an observed loan-token USD quote. Collateral TVL is not borrowing liquidity; no stablecoin peg is assumed.' }, summary: { requestedNetworks: requested.length, checkedNetworks: reports.length + coverage.filter(c => c.status === 'checkedEmptyRestCatalog').length, unsupportedIndexNetworks: coverage.filter(c => c.status === 'unsupportedByMorphoIndex').length, failedNetworks: coverage.filter(c => c.status === 'failed').length, allEnabledMorphoNetworksChecked: required.every(n => coverage.some(c => c.network === n && ['checked', 'checkedEmptyRestCatalog'].includes(c.status))), indexedMarketsScanned: sum('indexedMarketsScanned'), marketsWithUnconfiguredCollateral: sum('marketsWithUnconfiguredCollateral'), unconfiguredMarketsVerifiedOnChain: sum('unconfiguredMarketsVerifiedOnChain'), qualifyingMarkets: sum('qualifyingMarkets'), uniqueUnconfiguredChainAssets: assets.length, excludedZeroCashMarkets: sum('excludedZeroCashMarkets'), unknownUsdLiquidityMarkets: unknown.length }, networks: coverage, notes: ['Every checked catalog is paginated completely twice to verify its market-ID set. The index may lag newly created markets; historical CreateMarket logs are not enumerated.', 'Market identities, loan cash balances and oracle references are checked at one pinned block per chain. Snapshots across chains are not simultaneous.', 'Oracle references are the actual Morpho collateral/loan market oracles, not necessarily USD feeds or intrinsic-yield sources. Exposed feed/vault components are saved when readable.', 'Unsupported-index chains are excluded explicitly. An API rejection is not proof that no on-chain markets exist. Empty catalogs reflect indexed markets only.', 'Markets with missing USD prices or loan-token precision are listed separately; they are never assumed to exceed the threshold.', 'token-matches.json is not modified by this report.'], assets, marketsWithUnknownUsdLiquidity: unknown, warnings: reports.flatMap(r => r.warnings.map((warning: string) => ({ network: r.network, warning }))) };
  const path = 'analysis/morpho-non-ethereum-missing-collateral.json';
  await writeFile(path + '.tmp', JSON.stringify(report, null, 2) + '\n'); await rename(path + '.tmp', path);
  console.log(JSON.stringify(report.summary)); console.log(`Saved ${path}`);
  if (!report.summary.allEnabledMorphoNetworksChecked || report.summary.failedNetworks) process.exitCode = 1;
  return report;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) discoverNonEthereumCollateral().catch(() => { console.error('Cross-chain scan failed before a report could be finalized.'); process.exitCode = 1; });
