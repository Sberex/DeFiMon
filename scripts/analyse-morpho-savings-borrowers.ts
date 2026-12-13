import 'dotenv/config';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { formatUnits, getAddress, type Address } from 'viem';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { networkOrder, networkNames, portfolioNetwork } from '../src/networks.js';
import type { Portfolio, NetworkId } from '../src/types.js';
import type { DiscoveryMarket } from '../src/market-discovery.js';
import { configuredTokenRegistry } from '../server/token-registry.js';
import { networks } from '../server/networks.js';
import { createMorphoQuery } from '../server/morpho-api.js';
import { indexStrategyBorrowers } from '../server/strategy-borrower-index.js';
import { getCombinedPortfolio } from '../server/portfolio.js';
import { readMerklRewards, unavailableMerkl } from '../server/merkl.js';
import { applyMerklApr } from '../src/merkl-rates.js';
import { parseCookbook, updateCookbook, cookbookPositions, COOKBOOK_MIN_APR, hasCookbookEligibleHealth, qualifiesForCookbookApr } from '../src/cookbook.js';
import { qualifiesForTestCases, testCasesMinimumPositions } from '../src/app-config.js';
import { parseTestCases } from '../server/test-cases.js';
import { annualizedNplApr, positionMonthlyInterest } from '../src/monthly-interest.js';
import { isBadDebtPosition } from '../src/risk-assessment.js';
const REPORT = 'analysis/morpho-savings-borrower-scan.json', CACHE = '/tmp/defimon-savings-borrowers';
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Count actual debt-bearing positions, not deposits or asset rows; deduplicate Spark/Morpho aliases. */
export function borrowingPositionCount(portfolio: Portfolio): number {
  const positions = new Set<string>();
  for (const protocol of portfolio.protocols) {
    if (!['ok', 'partial'].includes(protocol.status)) continue;
    const chain = protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)];
    for (const p of protocol.positions) {
      if (!p.assets.some(a => Number.isFinite(a.borrowed) && a.borrowed > 0)) continue;
      const family = ['spark', 'morpho'].includes(protocol.id) && p.id.startsWith('morpho-') ? 'morpho' : protocol.id;
      positions.add(JSON.stringify([chain, family, p.id.toLowerCase()]));
    }
  }
  return positions.size;
}
export function walletPositionSummary(portfolio: Portfolio) {
  return portfolio.protocols.flatMap(protocol => protocol.positions.map(position => {
    const net = position.suppliedUsd !== null && position.debtUsd !== null ? position.suppliedUsd - position.debtUsd : null;
    const monthly = positionMonthlyInterest(position), apr = annualizedNplApr(monthly.nplUsd, net);
    return { protocol: protocol.id, chain: protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)], id: position.id, label: position.label, marketAddress: position.marketAddress, borrowing: position.assets.some(a => Number.isFinite(a.borrowed) && a.borrowed > 0), suppliedUsd: position.suppliedUsd, debtUsd: position.debtUsd, netValueUsd: net, monthlyNplUsd: monthly.nplUsd, apr, qualifies: net !== null && net > 0 && apr !== null && qualifiesForCookbookApr(apr, position, protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)]) && hasCookbookEligibleHealth(position) && !isBadDebtPosition(protocol.id, position) };
  }));
}
async function json(path: string) { return JSON.parse(await readFile(path, 'utf8')); }
async function save(path: string, data: any) { await writeFile(path + '.tmp', JSON.stringify(data, null, 2) + '\n'); await rename(path + '.tmp', path); }
async function run() {
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
  if (Math.abs(COOKBOOK_MIN_APR - .14) > 1e-12) throw Error('This batch requires the configured Cookbook threshold to be 14 percent');
  await mkdir(CACHE, { recursive: true });
  const manifest = await json('analysis/token-candidate-rate-sources.json');
  const assets = manifest.assets.filter((a: any) => a.sources.length > 0);
  if (assets.length !== 21) throw Error('Expected the 21 candidate savings assets with configured verified sources');
  for (const asset of assets) if (!Object.values(configuredTokenRegistry).some(t => t.category === 'Savings stablecoin' && same(t.addresses.ethereum ?? '', asset.address) && t.intrinsicOracles?.length)) throw Error('Savings config identity changed');
  let report: any;
  try { report = await json(REPORT); } catch { report = { schemaVersion: 1, startedAt: new Date().toISOString(), method: 'Complete current Morpho borrower ranking reconciled to native borrow shares. Top three per market; distinct wallets analysed with the same getCombinedPortfolio/readMerklRewards/applyMerklApr loaders and position APR functions used by Wallet Overview. Only actual borrowing positions count toward the configured test-case position minimum.', thresholdApr: .14, topBorrowersPerMarket: 3, assets: assets.map((a: any) => ({ group: Object.entries(configuredTokenRegistry).find(([, t]) => same(t.addresses.ethereum ?? '', a.address))![0], ethereumAddress: a.address })), catalogs: [], markets: [], wallets: [] }; }
  report.testCaseMinimumPositions = testCasesMinimumPositions;
  if (!report.catalogsComplete) {
    report.markets = []; report.catalogs = [];
    for (const network of networkOrder) {
      if (!networks[network].protocolIds.includes('morpho')) continue;
      const selected = report.assets.flatMap((a: any) => configuredTokenRegistry[a.group].addresses[network] ? [{ group: a.group, address: configuredTokenRegistry[a.group].addresses[network] }] : []);
      if (!selected.length) continue;
      const query = createMorphoQuery(fetch, network, new Set()); let total = -1; const rows: any[] = [];
      for (let skip = 0;; skip += 100) {
        const response: any = await query(`{markets(first:100,skip:${skip},orderBy:UniqueKey,orderDirection:Desc,where:{chainId_in:[${networks[network].id}],collateralAssetAddress_in:${JSON.stringify(selected.map((a: any) => a.address))}}){items{marketId collateralAsset{address name symbol decimals} loanAsset{address name symbol decimals}} pageInfo{count countTotal skip}}}`, {});
        const page = response.markets;
        if (!Array.isArray(page?.items) || page.pageInfo.skip !== skip || page.pageInfo.count !== page.items.length || !Number.isSafeInteger(page.pageInfo.countTotal)) throw Error('Incomplete savings market catalog');
        if (total === -1) total = page.pageInfo.countTotal;
        if (total !== page.pageInfo.countTotal || page.items.length !== Math.min(100, total - skip)) throw Error('Savings market catalog changed during pagination');
        rows.push(...page.items); if (rows.length === total) break;
      }
      if (new Set(rows.map(r => r.marketId.toLowerCase())).size !== rows.length) throw Error('Duplicate market catalog rows');
      for (const row of rows) {
        const source = selected.find((a: any) => same(a.address, row.collateralAsset.address)); if (!source) throw Error('Wrong collateral in savings catalog');
        report.markets.push({ network, chain: networkNames[network], group: source.group, marketId: row.marketId, collateralAsset: row.collateralAsset, loanAsset: row.loanAsset, status: 'pending' });
      }
      report.catalogs.push({ network, chain: networkNames[network], markets: rows.length, checkedAt: new Date().toISOString() });
      console.log(network, rows.length, 'matching markets');
    }
    report.catalogsComplete = true; await save(REPORT, report);
  }
  for (const market of report.markets) {
    if (market.status === 'ranked') continue;
    const m: DiscoveryMarket = { targetId: market.group, protocol: 'Morpho', network: market.network as NetworkId, market: market.marketId, label: `${market.group}/${market.loanAsset.symbol}`, supplyApr: 0, borrowApr: null, lltv: null, block: '', url: `https://app.morpho.org/${market.network}/market/${market.marketId}`, note: 'Borrower ranking only; APR is calculated from each full Wallet Overview snapshot.', supplyAsset: { address: market.collateralAsset.address, name: market.group, category: 'Savings stablecoin' }, borrowAsset: { address: market.loanAsset.address, name: market.loanAsset.symbol, category: 'Other' }, totalSupplyApr: null, liquidityUsd: null };
    let progress = 'Starting';
    try {
      const index = await indexStrategyBorrowers(m, value => { progress = value; }, AbortSignal.timeout(180000));
      market.status = 'ranked'; market.blockNumber = String(index.block); market.checkedAt = index.checkedAt; market.activeBorrowers = index.candidates.length;
      market.topBorrowers = index.candidates.slice(0, 3).map((b, i) => ({ rank: i + 1, address: b.address.toLowerCase(), rawBorrowed: String(b.rawBorrowed), borrowedAmount: formatUnits(b.rawBorrowed, index.decimals), borrowDecimals: index.decimals }));
      delete market.failureStage;
      console.log(market.group, market.loanAsset.symbol, index.candidates.length, 'active borrowers;', market.topBorrowers.length, 'selected');
    } catch { market.status = 'rankingFailed'; market.failureStage = progress; console.log(market.group, 'ranking unavailable at', progress); }
    await save(REPORT, report);
  }
  report.rankingComplete = report.markets.every((m: any) => m.status === 'ranked');
  report.distinctWallets = [...new Set<string>(report.markets.flatMap((m: any) => m.topBorrowers?.map((b: any) => b.address) ?? []))];
  // Re-evaluate checkpointed counts when the policy changes, without repeating wallet reads.
  if (!process.argv.includes('--rank-only')) {
    const cases = parseTestCases(await json('analysis/test-cases.json')), originalLength = cases.length;
    for (const wallet of report.wallets.filter((w: any) => w.status === 'analysed')) {
      wallet.testCaseEligible = qualifiesForTestCases(wallet.borrowingPositions);
      if (wallet.testCaseEligible && !cases.some(a => same(a, wallet.address))) {
        cases.push(getAddress(wallet.address)); wallet.addedToTestCases = true;
      }
    }
    if (cases.length !== originalLength) await save('analysis/test-cases.json', parseTestCases(cases));
  }
  report.summary = { assets: 21, markets: report.markets.length, rankedMarkets: report.markets.filter((m: any) => m.status === 'ranked').length, borrowerSelections: report.markets.reduce((sum: number, m: any) => sum + (m.topBorrowers?.length ?? 0), 0), uniqueWallets: report.distinctWallets.length, analysedWallets: report.wallets.filter((w: any) => w.status === 'analysed').length, qualifyingPositions: report.wallets.reduce((sum: number, w: any) => sum + (w.qualifyingPositions ?? 0), 0), testCaseEligibleWallets: report.wallets.filter((w: any) => w.testCaseEligible).length, testCasesAdded: report.wallets.filter((w: any) => w.addedToTestCases).length };
  await save(REPORT, report); console.log('Ranking:', JSON.stringify(report.summary));
  if (process.argv.includes('--rank-only')) return;
  let persistenceQueue = Promise.resolve();
  const persist = async (job: () => Promise<void>) => { const pending = persistenceQueue.then(job); persistenceQueue = pending.catch(() => {}); return pending; };
  async function analyseWallet(address: string) {
    const previous = report.wallets.find((w: any) => w.address === address);
    const incomplete = previous?.protocolCoverage?.some((p: any) => p.status !== 'ok' && p.balanceDiscoveryComplete !== true);
    if (previous?.status === 'analysed' && !(process.argv.includes('--retry-partial') && incomplete)) return;
    console.log('Analysing all networks:', address);
    try {
      const [raw, rewards] = await Promise.all([getCombinedPortfolio(getAddress(address)), readMerklRewards(getAddress(address)).catch(() => unavailableMerkl(address))]);
      const portfolio = applyMerklApr(raw, rewards).portfolio;
      await save(`${CACHE}/${address}.json`, portfolio);
      await persist(async () => {
      let cookbook = parseCookbook(await json('analysis/cookbook.json'));
      cookbook = updateCookbook(cookbook, portfolio); await save('analysis/cookbook.json', cookbook);
      const count = borrowingPositionCount(portfolio), cases = parseTestCases(await json('analysis/test-cases.json'));
      const alreadyTestCase = cases.some(a => same(a, address));
      if (qualifiesForTestCases(count) && !alreadyTestCase) await save('analysis/test-cases.json', parseTestCases([...cases, getAddress(address)]));
      const positions = walletPositionSummary(portfolio), qualifying = positions.filter(p => p.qualifies);
      const entry = { address, status: 'analysed', checkedAt: portfolio.updatedAt, snapshotSha256: createHash('sha256').update(JSON.stringify(portfolio)).digest('hex'), networks: portfolio.networks, protocolCoverage: portfolio.protocols.map(p => ({ protocol: p.id, chain: p.chain, status: p.status, message: p.message, balanceDiscoveryComplete: p.balanceDiscoveryComplete })), borrowingPositions: count, testCaseEligible: qualifiesForTestCases(count), addedToTestCases: previous?.addedToTestCases || (qualifiesForTestCases(count) && !alreadyTestCase), qualifyingPositions: qualifying.length, positions };
      report.wallets = [...report.wallets.filter((w: any) => w.address !== address), entry];
      report.summary.analysedWallets = report.wallets.filter((w: any) => w.status === 'analysed').length;
      report.summary.qualifyingPositions = report.wallets.reduce((sum: number, w: any) => sum + (w.qualifyingPositions ?? 0), 0);
      report.summary.testCaseEligibleWallets = report.wallets.filter((w: any) => w.testCaseEligible).length;
      report.summary.testCasesAdded = report.wallets.filter((w: any) => w.addedToTestCases).length;
      report.updatedAt = new Date().toISOString(); await save(REPORT, report);
      console.log(address, `${count} borrowing positions; ${qualifying.length} positions above 14%; ${report.summary.analysedWallets}/${report.distinctWallets.length} wallets`);
      });
    } catch { await persist(async () => { report.wallets = [...report.wallets.filter((w: any) => w.address !== address), { address, status: 'analysisFailed', checkedAt: new Date().toISOString(), reason: 'Full Wallet Overview lookup or verified persistence failed; previous data retained.' }]; await save(REPORT, report); }); console.log(address, 'analysis failed; retry required'); }
  }
  let nextWallet = 0;
  await Promise.all(Array.from({ length: process.argv.includes('--retry-partial') ? 1 : 3 }, async () => { while (nextWallet < report.distinctWallets.length) await analyseWallet(report.distinctWallets[nextWallet++]); }));
  report.complete = report.rankingComplete && report.distinctWallets.every((address: string) => report.wallets.some((w: any) => w.address === address && w.status === 'analysed'));
  const finalCookbook = parseCookbook(await json('analysis/cookbook.json'));
  report.summary.verifiedCookbookSnapshotsForAnalysedWallets = cookbookPositions(finalCookbook).filter(p => p.verification === 'verified' && report.distinctWallets.includes(p.address.toLowerCase())).length;
  report.summary.walletsWithIncompleteProtocolCoverage = report.wallets.filter((w: any) => w.protocolCoverage?.some((p: any) => p.status !== 'ok' && p.balanceDiscoveryComplete !== true)).length;
  report.provenance = { tokenConfigSha256: createHash('sha256').update(await readFile('config/token-matches.json')).digest('hex'), rateSourceManifestSha256: createHash('sha256').update(await readFile('analysis/token-candidate-rate-sources.json')).digest('hex') };
  report.finishedAt = new Date().toISOString(); await save(REPORT, report);
  parseCookbook(await json('analysis/cookbook.json')); parseTestCases(await json('analysis/test-cases.json'));
  console.log('Finished:', JSON.stringify(report.summary));
  if (!report.complete) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().catch(() => { console.error('Savings borrower analysis stopped. Checkpoint and existing Cookbook/test cases were retained; rerun to resume.'); process.exitCode = 1; });
