import { predictionRouter } from './prediction-markets/api.js';
import { optionsRouter } from './options/api.mjs';
import { improvedDrive, improvedView } from './options/v2/run.mjs';
import parameters from '../config/config.json' with { type: 'json' };
import { anonymousOAuthRouter } from './chatgpt/anonymous-oauth.js';
import { chatGptRouter } from './chatgpt/plugin.js';
import { PRIVATE_HISTORY } from './chatgpt/simple-view.js';
import { testScriptSource } from './chatgpt/check-source.js';
import { Told } from './chatgpt/answers.js';
import { nodeInUse } from './nodes.js';
import { compressionState } from './compress.js';
import { alchemyKey } from './tx-history/alchemy.js';
import { loadPendleStrategyAssets } from './pendle-strategy-assets.js';
import { activePendlePtAssets, type PendlePtStrategyAsset } from '../src/pendle-strategy-assets.js';
import { readVaultActionSnapshot, quoteVaultAction, vaultActionIdentity, VaultActionError } from './morpho-vault-actions.js';
import { createStrategyBorrowerService } from './strategy-borrowers.js';
import { readSavingsCatalogRate } from './savings-catalog.js';
import { isPeggedSavingsAsset, readPeggedCatalogRate } from './pegged-catalog.js';
import { configuredTokenRegistry } from './token-registry.js';
import { pendleCatalog } from './pendle.js';
import { pendleSafetyMap, pendleSafetyMarket } from '../src/pendle-safety.js';
import { readPharosGrades } from './pharos-safety.js';
import { discoveryModeResult, type DiscoveryQuery, type DiscoveryResult } from '../src/market-discovery.js';
import { validateStrategyQuery, strategyDiscovery } from '../src/leveraged-strategies.js';
import { peggedFamilies } from '../src/pegged-markets.js';
import { discoverMarkets, parseDiscoveryQuery, parseDiscoveryListQuery, filterDiscoveryList, discoveryRunQueries, mergeDiscoveryResults, type DiscoveryListQuery, type DiscoveryScope } from './market-discovery.js';
import { TooManyWatched, type WalletHistoryStore } from './wallet-history-store.js';
import { AnswerError } from './address-answers.js';
import type { WalletSnapshotStore } from './wallet-snapshot-store.js';
import { recentTransactions, type RecentTransactions } from './tx-history/recent.js';
import { isRebuildActive, type WalletMonthsReport } from '../src/wallet-months.js';
import { publicUnsupportedProtocols, type UnsupportedProtocolsFile } from '../src/unsupported-protocols.js';
import type { HistorySummaryStore } from './history-summary-store.js';
import type { WalletMonthsStore } from './wallet-months-store.js';
import { GITHUB_DATA_FILES, dataFilesFromEnv, githubDataFileUrl, type DataFileName, type DataFiles } from './data-files.js';
import { firstHistoryStart, historyStart, oneMonthEarlier, parseHistoryScheduleInput } from '../src/history-schedule.js';
import { githubRebuildDispatcher, type RebuildDispatcher } from './history-rebuild-dispatch.js';
import { forVisitor, parseManualPriceInput, type WalletHistoryResponse } from '../src/wallet-history.js';
import { parsePositionAlertInput, presentRules } from '../src/alert-rules.js';
import { marketAlertsSupported } from '../src/alert-support.js';
import type { TestCasesStore } from './test-cases.js';
import { privateWalletsFromEnv, type CookbookStore } from './cookbook-store.js';
import { firstTransactionTime } from './tx-history/first-transaction.js';
import { emptyCookbook } from '../src/cookbook.js';
import { applyMerklApr } from '../src/merkl-rates.js';
import express from 'express';
import { WalletNameError, resolveWalletName, type NameResolver } from './ens.js';
import { apiCors } from './cors.js';
import { createSignIn, JOB_HEADER, sendSignInError, SignInError, signInRouter, type SignIn } from './sign-in.js';
import { createRoomService } from './room-reader.js';
import { roomMarket, roomMarkets } from './market-room.js';
import { parseRoomAlertInput } from '../src/room-alerts.js';
import { MARKET_OUTLOOK } from '../src/market-report.js';
import { marketReportRoutes, reportFromDrive, type ReportReader } from './market-report.js';
import { adminRouter, githubJobs, type JobsReader } from './admin.js';
import { countUsage, createUsage, type Usage } from './usage.js';
import { createSettingsFile, type SettingsFile } from './settings-file.js';
import { createGate, isVisibleTo } from './wallet-access.js';
import { securityHeaders } from './security-headers.js';
import { walletMonitorState } from '../src/monitor-status.js';
import { searchMarkets } from './market-search.js';
import { createRecentSearches } from './recent-searches.js';
import { exitService, parseExitQueries, type ExitQuery } from './exits.js';
import type { ComparisonTarget } from '../src/market-comparison.js';
import { getAddress, isAddress, type Address } from 'viem';
import type { TradingDays } from '../src/bad-day.js';
import type { ExchangeResult } from '../src/exchanges.js';
import type { HyperliquidResult } from '../src/hyperliquid.js';
import { getCombinedPortfolio, getPortfolio } from './portfolio.js';
import type { ExtraTokens, MerklRewards, NetworkId, Portfolio } from '../src/types.js';
import { isNetworkId } from '../src/networks.js';
import { readMerklRewards, unavailableMerkl } from './merkl.js';
import { networks } from './networks.js';
import { useSavedRyskOpenings } from './rysk/saved-openings.js';
export function createApp(load: (wallet: Address, network: NetworkId, extraTokens?: ExtraTokens, options?: { protocols?: readonly string[]; pools?: boolean; signal?: AbortSignal }) => Promise<Portfolio> = (wallet, network, extraTokens, options) => getPortfolio(wallet, network, extraTokens, options), loadRewards: (wallet: Address) => Promise<MerklRewards> = readMerklRewards, loadMarkets = searchMarkets, cookbook?: CookbookStore, testCases?: TestCasesStore, history?: WalletHistoryStore, loadDiscovery = discoverMarkets, loadSafetyGrades = readPharosGrades, loadSavingsCatalog = readSavingsCatalogRate, borrowers = createStrategyBorrowerService({ cookbook, history }), loadStrategyAssets = loadPendleStrategyAssets, loadPeggedCatalog = readPeggedCatalogRate, snapshots?: WalletSnapshotStore, dataFiles: DataFiles | null = null, historySummaries: HistorySummaryStore | null = null, walletMonths: WalletMonthsStore | null = null, loadRecent: (report: WalletMonthsReport) => Promise<RecentTransactions> = recentTransactions, dispatchRebuild: RebuildDispatcher = githubRebuildDispatcher(), checkExits = exitService(), loadHyperliquid?: (wallet: string) => Promise<HyperliquidResult>, resolveName: NameResolver = resolveWalletName, loadExchanges?: (wallet: string) => Promise<ExchangeResult[]>, loadBadDays?: (hyperliquid?: HyperliquidResult, exchanges?: ExchangeResult[]) => Promise<TradingDays | null>, signIn: SignIn = createSignIn(), loadRoom = createRoomService(), readReport: ReportReader = reportFromDrive(), usage: Usage = createUsage(), settingsFile: SettingsFile = createSettingsFile(), readJobs: JobsReader = githubJobs()) {
  const app = express();
  // Wallets with history on reuse their verified Rysk premium transactions instead of searching logs.
  useSavedRyskOpenings(history ?? null);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.get('/.well-known/openai-apps-challenge', (req, res) => {
    // Public proof for this origin only. Render can rotate it without a new build.
    const token = process.env.OPENAI_APPS_CHALLENGE?.trim() ||
      (req.hostname.toLowerCase() === 'mcp.sberex.com' ? '3Azssh_wTCUr7wtke7sdE4E3buD0t2S2TlCMOaQ8fmA' : '');
    res.set('Cache-Control', 'no-store').type('text/plain');
    if (!token) return void res.sendStatus(404);
    res.send(token);
  });
  // The Claude directory lists the MCP server as OAuth, so mcp.sberex.com offers an automatic, account-free sign-in.
  if (process.env.DEFIMON_MCP_ENABLED === 'true') app.use(anonymousOAuthRouter());
  // Everywhere else discovery paths must 404 (not the SPA page) so MCP clients see an authless server.
  app.use('/.well-known', (_req, res) => void res.status(404).set('Cache-Control', 'no-store').json({ error: 'Not found' }));
  // MCP clients fall back to these default OAuth endpoints when metadata is missing; answer 404, not the SPA page.
  app.all(['/authorize', '/token', '/register'], (_req, res) => void res.status(404).set('Cache-Control', 'no-store').json({ error: 'Not found' }));
  const validHistoryWallet = (address: string) => isAddress(address, { strict: true }) && !/^0x0{40}$/i.test(address);
  app.use('/api', apiCors);
  countUsage(app, usage, signIn);
  /** Every wallet address that reaches the server is kept, also without a wallet check. Never holds up or fails the request. */
  const seen = (req: express.Request, address: unknown) => {
    // Past apiCors, an Origin is always one of our own pages.
    const from = testScriptSource(req.headers) ?? (req.get('Origin') || req.get('Sec-Fetch-Site') === 'same-origin' ? 'web' : 'other');
    if (typeof address === 'string' && validHistoryWallet(address)) void history?.recordSeen?.([address], from).catch(() => console.warn('Could not save a wallet address.'));
  };
  /** Who may see the private parts of a wallet (server/wallet-access.ts). */
  const gate = createGate(signIn, walletMonths);
  app.use('/api/admin', adminRouter({ gate, history, usage, files: dataFiles, settings: settingsFile, jobs: readJobs }));
  // Runs for each route with a wallet in its path, new ones too, before anything is read for that wallet. The address is kept
  // after the answer, so a wallet check has saved it first.
  app.param('address', (req, res, next, address) => {
    res.once('close', () => seen(req, address)); if (!validHistoryWallet(address)) { next(); return; }
    gate.check(req, address, `${req.method === 'HEAD' ? 'GET' : req.method} ${req.route.path}`).then(() => next(), error => { res.setHeader('Cache-Control', 'no-store'); sendSignInError(res, error); });
  });
  /** A wallet whose owner signed in on /marketoutlook. Said before any other request about it, so a new wallet is known to come from there. */
  const fromMarketOutlook = (req: express.Request, address: string) => { void history?.recordCheck(getAddress(address), testScriptSource(req.headers) ?? MARKET_OUTLOOK).catch(() => console.warn('Could not save a wallet address.')); };
  app.use('/api/auth', signInRouter(signIn, (req, address, page) => { if (page === MARKET_OUTLOOK) fromMarketOutlook(req, address); }));
  marketReportRoutes(app, signIn, readReport, fromMarketOutlook);
  /** A saved wallet as this person may see it: alerts and History settings are left out when the owner chose "Only me". */
  const shownTo = async (req: express.Request, address: string, saved: WalletHistoryResponse) => { const closed = await gate.closed(address, req).catch(() => 'unknown' as const); return closed ? forVisitor(saved, closed) : saved; };
  app.use('/api/prediction-markets', predictionRouter());
  app.use('/api/options/v1', optionsRouter());
  app.use('/api/options/v2', optionsRouter(undefined, improvedView, improvedDrive));
  let activeVaultActions=0;
  app.get('/api/morpho-vaults/:network/:vault', async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    let id;
    try {if(Object.keys(req.query).some(k=>k!=='account'))throw Error();id=vaultActionIdentity(req.params.network,req.params.vault,req.query.account);seen(req, id.account);}
    catch {res.status(400).json({error:'Choose a supported Morpho network, vault and wallet.'});return;}
    if(id.account)try{await gate.checkSecret(req,id.account);}catch(error){sendSignInError(res,error);return;}
    if(activeVaultActions>=parameters.server.vaultReadsAtOnce){res.status(429).json({error:'Vault reads are busy. Retry shortly.'});return;}
    activeVaultActions++;
    try{res.json(await readVaultActionSnapshot(id.network,id.vault,id.account));}
    catch(error){res.status(503).json({error:error instanceof VaultActionError?error.message:'Vault state could not be verified. Check this network’s connection and retry.'});}
    finally{activeVaultActions--;}
  });
  app.post('/api/morpho-vaults/:network/:vault/quote',express.json({limit:'4kb'}),async(req,res)=>{
    res.setHeader('Cache-Control','no-store');let id;
    try{if(Object.keys(req.query).length)throw Error();id=vaultActionIdentity(req.params.network,req.params.vault);}
    catch{res.status(400).json({error:'Choose a supported Morpho vault.'});return;}
    if(typeof req.body?.account==='string')try{await gate.checkSecret(req,req.body.account);}catch(error){sendSignInError(res,error);return;}
    if(activeVaultActions>=parameters.server.vaultReadsAtOnce){res.status(429).json({error:'Vault quotes are busy. Retry shortly.'});return;}
    activeVaultActions++;
    seen(req, req.body?.account);
    try{res.json(await quoteVaultAction(id.network,id.vault,req.body));}
    catch(error){res.status(error instanceof VaultActionError?400:503).json({error:error instanceof VaultActionError?error.message:'A current transaction quote could not be verified. Refresh balances and retry.'});}
    finally{activeVaultActions--;}
  });
  let activeSavings = 0;
  app.get('/api/savings-stablecoins/:group', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const group = req.params.group;
    if (!Object.hasOwn(configuredTokenRegistry, group) || configuredTokenRegistry[group].category !== 'Savings stablecoin') { res.status(404).json({ error: 'Choose a configured Savings stablecoin.' }); return; }
    if (activeSavings >= parameters.server.savingsRatesAtOnce) { res.setHeader('Retry-After', '2'); res.status(429).json({ error: 'Rate calculations are busy. Retry shortly.' }); return; }
    activeSavings++;
    try { res.json(await loadSavingsCatalog(group)); }
    catch { res.status(503).json({ error: 'This intrinsic rate could not be verified. It is unavailable, not zero.' }); }
    finally { activeSavings--; }
  });
  // Pegged assets (Savings ETH, then Savings BTC) share the savings-rate concurrency limit.
  app.get('/api/pegged-assets/:group', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const group = req.params.group;
    if (!isPeggedSavingsAsset(group)) { res.status(404).json({ error: 'Choose a configured Savings ETH or Savings BTC asset.' }); return; }
    if (activeSavings >= parameters.server.savingsRatesAtOnce) { res.setHeader('Retry-After', '2'); res.status(429).json({ error: 'Rate calculations are busy. Retry shortly.' }); return; }
    activeSavings++;
    try { res.json(await loadPeggedCatalog(group)); }
    catch { res.status(503).json({ error: 'This intrinsic rate could not be verified. It is unavailable, not zero.' }); }
    finally { activeSavings--; }
  });
  app.get('/api/pendle-safety-assets/:network', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!isNetworkId(req.params.network) || ['arc', 'avalanche'].includes(req.params.network)) { res.status(400).json({ error: 'Choose a supported Pendle network.' }); return; }
    const network = req.params.network, chainId = networks[network].id;
    try { const markets = (await pendleCatalog(network)).map(m => pendleSafetyMarket(m, chainId)).filter(m => m !== null); res.json({ chainId, markets }); }
    catch { res.status(503).json({ error: 'Pendle underlying assets could not be checked.' }); }
  });
  app.get('/api/safety-grades', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json(await loadSafetyGrades()); }
    catch { res.status(503).json({ error: 'Pharos safety grades are temporarily unavailable. Assets are shown as Not Rated until grades can be checked.' }); }
  });
  // Only the public Cookbook is served by name (from GitHub, so downloads do not use the API's bandwidth). The other
  // data files (wallet history, test cases, alert state and notifications, Telegram receipts) list every saved wallet
  // with its alert settings, so they stay private in Google Drive and are never served whole.
  app.get('/api/data/:name', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const name = req.params.name;
    if (!(GITHUB_DATA_FILES as readonly string[]).includes(name) || Object.keys(req.query).some(k => k !== 'minute')) { res.status(404).json({ error: 'Unknown data file.' }); return; }
    res.redirect(302, githubDataFileUrl(name as DataFileName));
  });
  // Alerts page: monitor status for one wallet. Only the tracker's run times and this wallet's own watches are returned.
  const monitorCache = new Map<string, { until: number; body: unknown }>();
  const MONITOR_FILES: Record<string, string> = { positions: 'position-alert-state.json', 'free-money': 'free-money-state.json', room: 'room-alert-state.json' };
  app.get('/api/monitor-status/:kind/:address', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const name = Object.hasOwn(MONITOR_FILES, req.params.kind) ? MONITOR_FILES[req.params.kind] : null;
    if (!name || !validHistoryWallet(req.params.address) || Object.keys(req.query).some(k => k !== 'minute')) { res.status(400).json({ error: 'Choose a monitor and a valid wallet address.' }); return; }
    const cached = monitorCache.get(name);
    try {
      let state = cached && cached.until > Date.now() ? cached.body : undefined;
      if (state === undefined) {
        if (dataFiles) { const file = await dataFiles.read(`analysis/${name}`); state = file ? file.data : null; }
        else { const { readFile } = await import('node:fs/promises'); state = await readFile(new URL(`../analysis/${name}`, import.meta.url), 'utf8').then(JSON.parse, () => null); }
        monitorCache.set(name, { until: Date.now() + 30_000, body: state });
      }
      if (!state) { res.status(404).json({ error: 'The monitor has not recorded a run yet.' }); return; }
      res.json(walletMonitorState(state, req.params.address));
    } catch { res.status(503).json({ error: 'The monitor status is temporarily unavailable.' }); }
  });
  // `jobKey`: whether this server knows the key that one of our own jobs sent (scripts/wake-server.ts).
  app.get('/api/health', (req, res) => res.json({ status: 'ok', ...(req.get(JOB_HEADER) ? { jobKey: signIn.isJob(req) } : {}), nodes: nodeInUse(process.env.ETHEREUM_RPC_URL), compression: compressionState(), ethereumConfigured: Boolean(process.env.ETHEREUM_RPC_URL), plasmaConfigured: Boolean(process.env.PLASMA_RPC_URL || networks.plasma.defaultRpc), arbitrumConfigured: Boolean(process.env.ARBITRUM_RPC_URL || networks.arbitrum.defaultRpc), baseConfigured: Boolean(process.env.BASE_RPC_URL || networks.base.defaultRpc), bscConfigured: Boolean(process.env.BSC_RPC_URL || networks.bsc.defaultRpc), arcConfigured: Boolean(process.env.ARC_RPC_URL || networks.arc.defaultRpc), monadConfigured: Boolean(process.env.MONAD_RPC_URL || networks.monad.defaultRpc), avalancheConfigured: Boolean(process.env.AVALANCHE_RPC_URL || networks.avalanche.defaultRpc), hyperevmConfigured: Boolean(process.env.HYPEREVM_RPC_URL || networks.hyperevm.defaultRpc), robinhoodConfigured: Boolean(process.env.ROBINHOOD_RPC_URL || networks.robinhood.defaultRpc), polygonConfigured: Boolean(process.env.POLYGON_RPC_URL || networks.polygon.defaultRpc), optimismConfigured: Boolean(process.env.OPTIMISM_RPC_URL || networks.optimism.defaultRpc), alchemyConfigured: alchemyKey() !== null }));
  app.get('/api/cookbook', async (_req, res) => {
    // Revalidate instead of no-store: an unchanged Cookbook (~200 KB compressed) is answered with 304 via its ETag.
    res.setHeader('Cache-Control', 'no-cache');
    try { res.json(cookbook ? await cookbook.read() : { data: emptyCookbook(), persistence: { mode: 'local', synced: true } }); }
    catch { res.status(503).json({ error: 'Cookbook snapshots are unavailable. Existing data has not been changed.' }); }
  });
  // Share the native rewards lookup used by the dashboard and Cookbook APRs.
  const rewardRequests = new Map<string, { until: number; value: Promise<MerklRewards> }>();
  function rewardsFor(wallet: Address) {
    const key = wallet.toLowerCase(), existing = rewardRequests.get(key);
    if (existing && existing.until > Date.now()) return existing.value;
    for (const [key, value] of rewardRequests) if (value.until < Date.now()) rewardRequests.delete(key);
    const entry = { until: Infinity, value: Promise.resolve().then(() => loadRewards(wallet)).catch(() => unavailableMerkl(wallet)) };
    entry.value = entry.value.then(result => {
      if(result.status === 'error' || result.aprStatus === 'error') { if(rewardRequests.get(key)===entry)rewardRequests.delete(key); }
      else entry.until=Date.now()+30000;
      return result;
    });
    rewardRequests.set(key,entry);return entry.value;
  }
  // The page and the plugins share one limit on exit checks: each one asks price services about many coins.
  let activeExits = 0;
  const runExits = async (queries: ExitQuery[]) => { activeExits++; try { return await checkExits(queries); } finally { activeExits--; } };
  if (process.env.DEFIMON_MCP_ENABLED === 'true') app.use('/mcp', chatGptRouter({ load, resolveName, loadHyperliquid, loadExchanges, rewardsFor, cookbook, loadSafetyGrades, history, testCases,
    isSecret: address => gate.locked(address), monthsFor: walletMonths ? async address => await gate.closed(address) ? PRIVATE_HISTORY : readMonths('months', address.toLowerCase()) : undefined,
    checkExits: async queries => { if (activeExits >= parameters.server.exitChecksAtOnce) throw Error('Exit checks are busy.'); return runExits(queries); },
    searchRates: targets => recentSearch(targets),
    markets: { search: (query, scope) => oneMarketSearch(() => cachedDiscovery(query, scope)), pendleAssets: loadStrategyAssets },
    pendleBasesFor: async network => ['arc', 'avalanche'].includes(network) ? new Map() : pendleSafetyMap((await pendleCatalog(network)).map(m => pendleSafetyMarket(m, networks[network].id)).filter(m => m !== null)) }));
  // Bound concurrent work. Qualifying lending snapshots are saved to Cookbook.
  let active = 0;
  let activeRewards = 0;
  app.get('/api/rewards/:address', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (Object.keys(req.query).length || !isAddress(req.params.address, { strict: true }) || /^0x0{40}$/i.test(req.params.address)) {
      res.status(400).json({ error: 'Enter a valid wallet address. Reward lookups do not accept extra parameters.' }); return;
    }
    if (activeRewards >= parameters.server.rewardChecksAtOnce) { res.setHeader('Retry-After', '10'); res.status(429).json({ error: 'Reward lookups are busy. Please refresh shortly.' }); return; }
    activeRewards++;
    const address = getAddress(req.params.address);
    try { res.json(await rewardsFor(address)); }
    catch { res.json(unavailableMerkl(address)); }
    finally { activeRewards--; }
  });
  // The website turns a wallet name into its address here first; every other route takes addresses only.
  app.get('/api/ens/:name', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    // The name of a private wallet does not lead anyone but its owner to the address.
    try { const found = await resolveName(req.params.name); seen(req, found.address); await gate.checkSecret(req, found.address); res.json(found); }
    catch (error) {
      if (error instanceof SignInError) { sendSignInError(res, error); return; }
      const known = error instanceof WalletNameError ? error : null;
      res.status(known?.kind === 'invalid' ? 400 : known?.kind === 'unknown' ? 404 : 503).json({ error: known?.message ?? 'Wallet names could not be looked up. Enter the wallet address.' });
    }
  });
  let activeMarkets = 0;
  /** A search for the plugins, inside the same limit of two at a time as the website's. */
  async function oneMarketSearch<T>(search: () => Promise<T>): Promise<T> {
    if (activeMarkets >= parameters.server.marketSearchesAtOnce) throw new Told('Market searches are busy. Ask again in a minute.');
    activeMarkets++;
    try { return await search(); } finally { activeMarkets--; }
  }
  // Only a search that has to be run counts towards the limit, not one that is reused.
  const recentSearch = createRecentSearches(targets => oneMarketSearch(() => loadMarkets(targets)));
  const discoveryCache = new Map<string,{until:number;value:ReturnType<typeof discoverMarkets>}>();
  app.get('/api/leveraged-strategies/assets',async(_req,res)=>{
    res.setHeader('Cache-Control','no-store');
    try{res.json({assets:activePendlePtAssets(await loadStrategyAssets()),checkedAt:new Date().toISOString()});}
    catch{res.status(503).json({error:'Pendle PT registry choices are temporarily unavailable.'});}
  });
  /** One shared discovery run per narrowed query: 60 s cache and in-flight sharing. */
  function cachedDiscovery(query: DiscoveryQuery, narrower: DiscoveryScope = {}): ReturnType<typeof discoverMarkets> {
    const scope=Object.keys(narrower).length?narrower:undefined,key=JSON.stringify(scope?[query,scope]:query),cached=discoveryCache.get(key);
    if(cached&&cached.until>Date.now())return cached.value;
    const entry={until:Number.POSITIVE_INFINITY,value:Promise.resolve().then(()=>scope?loadDiscovery(query,scope):loadDiscovery(query))};
    if(discoveryCache.size>=8){const oldest=[...discoveryCache].find(([,value])=>Number.isFinite(value.until));if(oldest)discoveryCache.delete(oldest[0]);}
    discoveryCache.set(key,entry);
    entry.value.then(()=>{entry.until=Date.now()+parameters.marketSearch.discoveryCacheSeconds*1000;},()=>{if(discoveryCache.get(key)===entry)discoveryCache.delete(key);});
    return entry.value;
  }
  /** A list search runs one narrowed discovery per chosen asset (two at a time) and counts as one of at most 2 concurrent searches. */
  async function runDiscovery(lists: DiscoveryListQuery, res: express.Response, respond: (result: DiscoveryResult) => void) {
    for(const [key,entry] of discoveryCache)if(entry.until<Date.now())discoveryCache.delete(key);
    const queries=discoveryRunQueries(lists);
    const cached=(q:DiscoveryQuery)=>(discoveryCache.get(JSON.stringify(q))?.until??0)>Date.now();
    if(!queries.every(cached)&&activeMarkets>=parameters.server.marketSearchesAtOnce){res.setHeader('Retry-After','10');res.status(429).json({error:'Market searches are busy. Try again shortly.'});return;}
    activeMarkets++;
    try{
      const results:DiscoveryResult[]=new Array(queries.length);let next=0;
      await Promise.all(Array.from({length:Math.min(2,queries.length)},async()=>{while(next<queries.length){const index=next++;results[index]=await cachedDiscovery(queries[index]);}}));
      respond(mergeDiscoveryResults(lists,results));
    }
    catch{res.status(503).json({error:'Market discovery is unavailable. Please retry.'});}
    finally{activeMarkets--;}
  }
  app.post(['/api/market-discovery', '/api/leveraged-strategies', ...peggedFamilies.map(f=>f.endpoint)], express.json({limit:'2kb'}), async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const pegged=peggedFamilies.find(f=>f.endpoint===req.path);
    if(pegged){
      // BTC / ETH pegged assets markets searches reuse the shared discovery run (cache and concurrency limit) and keep only pairs pegged to that asset.
      let query;try{if(Object.keys(req.query).length)throw Error();query=pegged.parse(req.body);}
      catch{res.status(400).json({error:pegged.queryError});return;}
      await runDiscovery(query,res,result=>res.json(pegged.result(discoveryModeResult(result),query)));
      return;
    }
    const strategy = req.path === '/api/leveraged-strategies';
    let pendleAssets: PendlePtStrategyAsset[] = [];
    const wantsPendle=[req.body?.supply].flat().some(id=>typeof id==='string'&&id.startsWith('pendle-pt:'));
    if(strategy)try{pendleAssets=await loadStrategyAssets();}catch{if(wantsPendle){res.status(503).json({error:'Pendle PT registry choices are temporarily unavailable.'});return;}}
    const activePts=strategy?activePendlePtAssets(pendleAssets):[];
    let lists;try { if(Object.keys(req.query).length)throw Error();lists=parseDiscoveryListQuery(req.body,one=>{const q=parseDiscoveryQuery(one,activePts);if(strategy)validateStrategyQuery(q,pendleAssets);}); }
    catch {res.status(400).json({error:strategy ? 'Choose Stablecoins, Savings stablecoins with a configured intrinsic oracle, or active registry Pendle PTs for Supply asset and Stablecoins for Borrow asset, or Any asset.' : 'Choose configured Supply assets and Borrow assets, or Any asset.'});return;}
    const respond = (raw: Awaited<ReturnType<typeof discoverMarkets>>) => { const result={...raw,markets:filterDiscoveryList(raw.markets,lists,activePts)}; const view = strategy ? strategyDiscovery(result,pendleAssets) : discoveryModeResult(result); res.json({...view, query: lists, ...(strategy ? {markets: view.markets.map(m => ({...m, borrowerMarketId: borrowers.register(m)}))} : {})}); };
    await runDiscovery(lists,res,respond);
  });
  app.post('/api/strategy-borrowers', express.json({limit:'2kb'}), (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const {marketId,offset=0,jobId}=req.body??{};
    if(Object.keys(req.query).length||!req.body||Object.keys(req.body).some(k=>!['marketId','offset','jobId'].includes(k))||typeof marketId!=='string'||!/^[a-f0-9]{64}$/.test(marketId)||!Number.isSafeInteger(offset)||offset<0||offset>50000||jobId!==undefined&&(typeof jobId!=='string'||!/^[a-f0-9-]{36}$/.test(jobId))){res.status(400).json({error:'Choose a market from a current strategy search and a valid borrower page.'});return;}
    try{const page=borrowers.poll(marketId,offset,jobId);res.status(page.status==='loading'?202:200).json(page);}
    catch(error){res.status(503).json({error:error instanceof Error?error.message:'Borrower analysis is unavailable.'});}
  });
  app.post('/api/recommendations', express.json({ limit: '96kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const targets = req.body?.targets;
    if (!req.body || Object.keys(req.body).some(k => k !== 'targets') || !Array.isArray(targets) || !targets.length || targets.length > 40 || targets.some(t => !t || typeof t !== 'object' || Object.keys(t).some(k => !['id', 'network', 'supplied', 'borrowed', 'supplyBasket', 'borrowBasket', 'deposit'].includes(k)) || (t.deposit !== undefined && (typeof t.deposit !== 'number' || !(t.deposit > 0 && t.deposit <= 1e18) || t.borrowed !== undefined)) || ['supplyBasket', 'borrowBasket'].some(k => t[k] !== undefined && (!Array.isArray(t[k]) || t[k].length > 20 || t[k].some((a: unknown) => typeof a !== 'string' || !isAddress(a, { strict: false }) || /^0x0{40}$/i.test(a)))) || typeof t.id !== 'string' || t.id.length > 240 || !t.id.length || !isNetworkId(t.network) || typeof t.supplied !== 'string' || !isAddress(t.supplied ?? '', { strict: false }) || /^0x0{40}$/i.test(t.supplied) || (t.borrowed !== undefined && (typeof t.borrowed !== 'string' || !isAddress(t.borrowed, { strict: false }) || /^0x0{40}$/i.test(t.borrowed)))) || new Set(targets.map(t => t.id)).size !== targets.length) {
      res.status(400).json({ error: 'Provide between 1 and 40 unique asset-pair targets with valid networks and token contract addresses.' }); return;
    }
    try { res.json(await recentSearch(targets as ComparisonTarget[], req.query.fresh === '1')); }
    catch (error) {
      if (error instanceof Told) { res.setHeader('Retry-After', '10'); res.status(429).json({ error: 'Market searches are busy. Try again shortly.' }); return; }
      res.status(503).json({ error: 'Market search is unavailable. Current wallet balances are unchanged.' });
    }
  });
  // "Can you get out today?" (Manifest rule 33): the ways out of up to `exits.mostCoins` coins at the wallet's amounts.
  app.post('/api/exits', express.json({ limit: '32kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let queries; try { if (Object.keys(req.query).length) throw Error(); queries = parseExitQueries(req.body); }
    catch { res.status(400).json({ error: 'Provide the coins to check, with their network, contract address and amount.' }); return; }
    if (activeExits >= parameters.server.exitChecksAtOnce) { res.setHeader('Retry-After', '10'); res.status(429).json({ error: 'Exit checks are busy. Try again shortly.' }); return; }
    try { res.json({ exits: await runExits(queries) }); }
    catch { res.status(503).json({ error: 'The exit check is unavailable. Your balances are unchanged.' }); }
  });
  // The form of the alert "Room in a full market": the markets that have caps, and one of them with all its coins.
  let activeRoomReads = 0;
  app.get('/api/room-markets', (req, res) => {
    if (Object.keys(req.query).length) { res.status(400).json({ error: 'No extra parameters are needed.' }); return; }
    res.setHeader('Cache-Control', 'public, max-age=3600'); res.json({ markets: roomMarkets });
  });
  app.get('/api/room-markets/:network/:protocol/:market', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const market = Object.keys(req.query).length ? undefined : roomMarket(req.params.network, req.params.protocol, req.params.market);
    if (!market) { res.status(400).json({ error: 'Choose a market from the list.' }); return; }
    if (activeRoomReads >= parameters.server.vaultReadsAtOnce) { res.setHeader('Retry-After', '5'); res.status(429).json({ error: 'Market reads are busy. Try again shortly.' }); return; }
    activeRoomReads++;
    try { res.json(await loadRoom(market)); }
    catch { res.status(503).json({ error: 'The market could not be read. Try again shortly.' }); }
    finally { activeRoomReads--; }
  });
  let activeHistoryWrites = 0;
  app.get('/api/wallet-history/:address', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Enter a valid wallet address without extra parameters.' }); return; }
    if (!history) { res.status(503).json({ error: 'Wallet history is not configured on this server.' }); return; }
    try { res.json(await shownTo(req, req.params.address, await history.readWallet(getAddress(req.params.address)))); }
    catch { res.status(503).json({ error: 'Saved wallet parameters are unavailable. Existing records have not been replaced.' }); }
  });
  // History page: the wallet's summary points (one per saved snapshot). Cached for 5 minutes per wallet; the
  // summaries change at most every 5 minutes (monitor workflow), and each read downloads the file from Drive.
  const summaryCache = new Map<string, { at: number; body: unknown }>();
  app.get('/api/wallet-history/:address/summary', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Enter a valid wallet address without extra parameters.' }); return; }
    if (!historySummaries) { res.status(503).json({ error: 'Saved history is not configured on this server.' }); return; }
    const key = req.params.address.toLowerCase(), cached = summaryCache.get(key);
    if (cached && Date.now() - cached.at < parameters.walletHistory.summaryCacheMinutes * 60_000) { res.json(cached.body); return; }
    try {
      const found = await historySummaries.read(key);
      const body = found?.summary ?? { version: 1, address: key, updatedAt: null, points: [] };
      if (summaryCache.size > 200) summaryCache.clear();
      summaryCache.set(key, { at: Date.now(), body });
      res.json(body);
    } catch { res.status(503).json({ error: 'Saved history could not be read right now. Try again in a few minutes.' }); }
  });
  // History → Months: the wallet rebuilt from its transactions (report and transaction ledger). Rebuilt once a day by
  // GitHub Actions, so a 10-minute cache per wallet is plenty. 404 means the wallet has not been rebuilt yet.
  const monthsCache = new Map<string, { at: number; body: unknown }>();
  const readMonths = async (part: 'months' | 'ledger', address: string): Promise<unknown> => {
    const key = `${part}:${address}`, cached = monthsCache.get(key);
    if (cached && Date.now() - cached.at < parameters.walletHistory.monthsCacheMinutes * 60_000) return cached.body;
    const body = part === 'months' ? await walletMonths!.months(address) : await walletMonths!.ledger(address);
    if (monthsCache.size > 200) monthsCache.clear();
    monthsCache.set(key, { at: Date.now(), body });
    return body;
  };
  for (const part of ['months', 'ledger'] as const) {
    app.get(`/api/wallet-history/:address/${part}`, async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Enter a valid wallet address without extra parameters.' }); return; }
      if (!walletMonths) { res.status(503).json({ error: 'Rebuilt history is not configured on this server.' }); return; }
      try {
        const body = await readMonths(part, req.params.address.toLowerCase());
        if (body) res.json(body); else res.status(404).json({ error: 'This wallet has not been rebuilt from its transactions yet.' });
      } catch { res.status(503).json({ error: 'Rebuilt history could not be read right now. Try again in a few minutes.' }); }
    });
  }
  // Live progress of the wallet's rebuild (History's tracker). Kept 10 s per wallet. When a rebuild has finished after
  // the cached report was read, the cached report and ledger are dropped so the page gets the new ones.
  const progressCache = new Map<string, { at: number; body: unknown }>();
  app.get('/api/wallet-history/:address/progress', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Enter a valid wallet address without extra parameters.' }); return; }
    if (!walletMonths?.progress) { res.status(503).json({ error: 'Rebuilt history is not configured on this server.' }); return; }
    const address = req.params.address.toLowerCase(), cached = progressCache.get(address);
    try {
      const body = cached && Date.now() - cached.at < 10_000 ? cached.body as Awaited<ReturnType<NonNullable<typeof walletMonths.progress>>> : await walletMonths.progress(address);
      if (!cached || Date.now() - cached.at >= 10_000) { if (progressCache.size > 200) progressCache.clear(); progressCache.set(address, { at: Date.now(), body }); }
      if (body?.status === 'done' && body.finishedAt) for (const part of ['months', 'ledger']) { const k = `${part}:${address}`, c = monthsCache.get(k); if (c && c.at < Date.parse(body.finishedAt)) monthsCache.delete(k); }
      if (body) res.json(body); else res.status(404).json({ error: 'No rebuild has been tracked for this wallet yet.' });
    } catch { res.status(503).json({ error: 'Rebuild progress could not be read right now.' }); }
  });
  // Hidden page /protocols: protocols DeFiMon does not support, from every rebuilt wallet (Drive file
  // unsupported-protocols.json, refreshed after each daily rebuild). Wallet addresses are shortened. Kept 10 minutes.
  let unsupportedCache: { at: number; body: UnsupportedProtocolsFile | null } | null = null;
  app.get('/api/unsupported-protocols', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex');
    if (Object.keys(req.query).length) { res.status(400).json({ error: 'This list takes no parameters.' }); return; }
    if (!walletMonths?.unsupportedProtocols) { res.status(503).json({ error: 'Rebuilt history is not configured on this server.' }); return; }
    try {
      if (!unsupportedCache || Date.now() - unsupportedCache.at >= parameters.walletHistory.monthsCacheMinutes * 60_000) {
        const file = await walletMonths.unsupportedProtocols();
        unsupportedCache = { at: Date.now(), body: file ? publicUnsupportedProtocols(file, privateWalletsFromEnv()) : null };
      }
      if (unsupportedCache.body) res.json(unsupportedCache.body); else res.status(404).json({ error: 'The list has not been made yet. It is written after the daily history rebuild.' });
    } catch { res.status(503).json({ error: 'The list could not be read right now. Try again in a few minutes.' }); }
  });
  // Transactions after the daily rebuild, read when a person opens History for the wallet (usually less than 24 hours
  // of blocks on each rebuilt network). One read at a time; results kept 10 minutes per wallet.
  const recentCache = new Map<string, { at: number; body: RecentTransactions }>();
  let recentBusy = false;
  app.get('/api/wallet-history/:address/recent', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Enter a valid wallet address without extra parameters.' }); return; }
    if (!walletMonths) { res.status(503).json({ error: 'Rebuilt history is not configured on this server.' }); return; }
    const address = req.params.address.toLowerCase(), cached = recentCache.get(address);
    if (cached && Date.now() - cached.at < parameters.walletHistory.monthsCacheMinutes * 60_000) { res.json(cached.body); return; }
    if (recentBusy) { res.setHeader('Retry-After', '20'); res.status(429).json({ error: 'New transactions are being read for another wallet. Try again in a minute.' }); return; }
    recentBusy = true;
    try {
      const report = await walletMonths.months(address);
      if (!report) { res.status(404).json({ error: 'This wallet has not been rebuilt from its transactions yet.' }); return; }
      const body = await loadRecent(report);
      if (recentCache.size > 100) recentCache.clear();
      recentCache.set(address, { at: Date.now(), body });
      res.json(body);
    } catch { res.status(503).json({ error: 'New transactions could not be read right now. Try again in a few minutes.' }); }
    finally { recentBusy = false; }
  });
  app.post('/api/wallet-history/:address/liquidation-prices', express.json({ limit: '16kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let input;
    try {
      if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) throw new Error();
      input = parseManualPriceInput(req.body);
    } catch { res.status(400).json({ error: 'Provide a valid wallet, network, protocol, position ID and collateral contract prices in USD (zero or greater).' }); return; }
    if (!history) { res.status(503).json({ error: 'Wallet history is not configured on this server.' }); return; }
    if (activeHistoryWrites >= parameters.server.settingsSavesAtOnce) { res.setHeader('Retry-After', '5'); res.status(429).json({ error: 'Saving prices is busy. Press Calculate again shortly.' }); return; }
    activeHistoryWrites++;
    try { res.json(await shownTo(req, req.params.address, await history.savePrices(getAddress(req.params.address), input))); }
    catch { res.status(503).json({ error: 'Collateral price assumptions could not be saved. Your calculation is still available; press Calculate to retry.' }); }
    finally { activeHistoryWrites--; }
  });
  app.post('/api/wallet-history/:address/alerts', express.json({ limit: '16kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let input;
    try {
      if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) throw new Error();
      input = parsePositionAlertInput(req.body);
      if (input.protocol === 'rysk' && input.positionId.split(':')[1] !== req.params.address.toLowerCase()) throw new Error();
    } catch { res.status(400).json({ error: 'Provide a valid position and alert rules. Utilization must be 0–100%; enabled percentage rules require a threshold.' }); return; }
    const { freeMoney, borrowMore } = presentRules(input.rules);
    if (!marketAlertsSupported(input.network, input.protocol, input.positionId) && (freeMoney || borrowMore)) {
      res.status(400).json({ error: 'The alerts about the market are not available for this position: DeFiMon has no verified reading of its market.' }); return;
    }
    if (!history) { res.status(503).json({ error: 'Wallet history is not configured on this server.' }); return; }
    if (activeHistoryWrites >= parameters.server.settingsSavesAtOnce) { res.setHeader('Retry-After', '5'); res.status(429).json({ error: 'Saving preferences is busy. Press Save alerts again shortly.' }); return; }
    activeHistoryWrites++;
    try { res.json(await history.saveAlerts(getAddress(req.params.address), input)); }
    catch { res.status(503).json({ error: 'Alert preferences could not be saved. Your selections are still available; press Save alerts to retry.' }); }
    finally { activeHistoryWrites--; }
  });
  // Two switches per wallet: a message when a limit is crossed or a position weakens (server/limit-alerts.ts), and all its loans and coins watched every five minutes (server/wallet-guard.ts).
  for (const [path, save] of [['limit-alerts', 'saveLimitAlerts'], ['loan-alerts', 'saveLoanAlerts']] as const) app.post(`/api/wallet-history/:address/${path}`, express.json({ limit: '1kb' }), async (req: express.Request<{ address: string }>, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length || !req.body || Object.keys(req.body).join() !== 'enabled' || typeof req.body.enabled !== 'boolean') { res.status(400).json({ error: 'The alert setting is invalid.' }); return; }
    if (!history) { res.status(503).json({ error: 'Wallet history is not configured on this server.' }); return; }
    if (activeHistoryWrites >= parameters.server.settingsSavesAtOnce) { res.setHeader('Retry-After', '5'); res.status(429).json({ error: 'Saving is busy. Try again shortly.' }); return; }
    activeHistoryWrites++;
    try { res.json(await history[save](getAddress(req.params.address), req.body.enabled)); }
    catch (error) {
      if (error instanceof TooManyWatched) { res.status(409).json({ error: error.message }); return; }
      res.status(503).json({ error: 'The alert setting could not be saved. Try again.' });
    }
    finally { activeHistoryWrites--; }
  });
  // "Room in a full market": one coin of one market, which the wallet need not hold (server/room-alerts.ts).
  app.post('/api/wallet-history/:address/room-alerts', express.json({ limit: '1kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let input;
    try { if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) throw new Error(); input = parseRoomAlertInput(req.body); }
    catch { res.status(400).json({ error: 'Choose a market, a coin and an amount above zero.' }); return; }
    if (!history) { res.status(503).json({ error: 'Wallet history is not configured on this server.' }); return; }
    if (activeHistoryWrites >= parameters.server.settingsSavesAtOnce) { res.setHeader('Retry-After', '5'); res.status(429).json({ error: 'Saving is busy. Try again shortly.' }); return; }
    activeHistoryWrites++;
    try {
      let symbol: string | undefined;
      if (input.enabled) {
        // The coin has to be in the market and to have a cap. Its name in the message comes from the chain, never from the request.
        const market = roomMarket(input.network, input.protocol, input.market), coin = market && (await loadRoom(market)).coins.find(c => c.reserve === input.reserve);
        if (!coin || coin.cap === null) { res.status(400).json({ error: 'This market has no cap for that coin. Choose another one from the list.' }); return; }
        symbol = coin.symbol;
      }
      res.json(await history.saveRoomAlert(getAddress(req.params.address), input, symbol));
    } catch (error) {
      if (error instanceof TooManyWatched) { res.status(409).json({ error: error.message }); return; }
      res.status(503).json({ error: 'The alert could not be saved. Try again.' });
    } finally { activeHistoryWrites--; }
  });
  // "Rebuild history daily" (History): only the preference is saved. Wallet snapshots are retired: the daily rebuild
  // (.github/workflows/wallet-history-rebuild.yml) runs its own fresh wallet check and replays transactions from it.
  let activeHistorySchedules = 0;
  app.post('/api/wallet-history/:address/history-schedule', express.json({ limit: '1kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let input;
    try {
      if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) throw new Error();
      input = parseHistoryScheduleInput(req.body);
    } catch { res.status(400).json({ error: 'The history setting is invalid.' }); return; }
    if (!history) { res.status(503).json({ error: 'Wallet history is not configured on this server.' }); return; }
    if (activeHistorySchedules >= parameters.server.settingsSavesAtOnce) { res.setHeader('Retry-After', '10'); res.status(429).json({ error: 'Wallet history is busy. Try again shortly.' }); return; }
    activeHistorySchedules++;
    try { res.json(await history.saveHistorySchedule(getAddress(req.params.address), input)); }
    catch { res.status(503).json({ error: 'The wallet history setting could not be saved. Try again.' }); }
    finally { activeHistorySchedules--; }
  });
  // History → "Add one more month": the rebuild reaches one month further back, and a rebuild of this wallet starts now
  // (GitHub Actions) when the server may start it; otherwise the month is added at the next daily rebuild.
  // Manual and extension requests share the same per-wallet dispatch and cooldown.
  const REBUILD_PAUSE_MS = parameters.walletHistory.rebuildPauseMinutes * 60_000;
  const lastDispatch = new Map<string, number>();
  const pending = new Map<string, Promise<boolean>>();
  async function startRebuild(key: string, again = false) {
    const now = Date.now(); if (again) lastDispatch.delete(key);
    for (const [wallet, at] of lastDispatch) if (now - at >= REBUILD_PAUSE_MS) lastDispatch.delete(wallet);
    if (lastDispatch.has(key)) return 'already-started';
    const existing = pending.get(key);
    if (existing) return await existing ? 'already-started' : 'next-daily';
    const request = dispatchRebuild(key).catch(() => false);
    pending.set(key, request);
    try {
      if (!await request) return 'next-daily';
      lastDispatch.set(key, now);
      progressCache.delete(key);
      return 'started';
    } finally { pending.delete(key); }
  }
  app.post('/api/wallet-history/:address/rebuild', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Check a valid wallet address first.' }); return; }
    if (!history) { res.status(503).json({ error: 'Wallet history is not configured on this server.' }); return; }
    const address = getAddress(req.params.address), key = address.toLowerCase();
    try {
      const { wallet } = await history.readWallet(address);
      if (wallet?.address.toLowerCase() !== key) { res.status(409).json({ error: 'Check this wallet in Wallet overview first.' }); return; }
      const progress = await walletMonths?.progress?.(key);
      if (isRebuildActive(progress)) {
        res.status(409).json({ error: 'A rebuild is already running for this wallet.' }); return;
      }
      const rebuild = await startRebuild(key);
      if (rebuild === 'already-started') {
        const seconds = Math.max(1, Math.ceil(((lastDispatch.get(key) ?? Date.now()) + REBUILD_PAUSE_MS - Date.now()) / 1000));
        res.setHeader('Retry-After', String(seconds));
        res.status(429).json({ error: `A rebuild was requested recently. Try again in ${Math.ceil(seconds / 60)} min.` }); return;
      }
      if (rebuild === 'next-daily') { res.status(503).json({ error: 'GitHub could not start the rebuild. Check the server’s Actions write permission and try again.' }); return; }
      res.status(202).json({ rebuild, requestedAt: lastDispatch.get(key) });
    } catch { res.status(503).json({ error: 'Could not check this wallet’s rebuild status. Try again.' }); }
  });
  // Monthly questions about addresses (docs/history/address-questions.md). The reply holds open questions only. What somebody answered is
  // written to the wallet's private file, and only the signed-in owner gets it back (`GET answers`). A draft kept with "Save and finish
  // later" can be read again until it is finished or deleted.
  app.get('/api/wallet-history/:address/questions', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Enter a valid wallet address without extra parameters.' }); return; }
    if (!walletMonths?.questions) { res.status(503).json({ error: 'Rebuilt history is not configured on this server.' }); return; }
    try {
      const body = await walletMonths.questions(req.params.address.toLowerCase());
      if (body) res.json(body); else res.status(404).json({ error: 'There are no questions for this wallet yet. They come with its next history rebuild.' });
    } catch { res.status(503).json({ error: 'The questions could not be read right now. Try again in a few minutes.' }); }
  });
  let activeAnswers = 0;
  app.post('/api/wallet-history/:address/answers', express.json({ limit: '512kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Check a valid wallet address first.' }); return; }
    if (!walletMonths?.answer) { res.status(503).json({ error: 'Answers can’t be saved on this server.' }); return; }
    if (activeAnswers >= parameters.server.answerSavesAtOnce) { res.setHeader('Retry-After', '10'); res.status(429).json({ error: 'Nothing was saved, because the server is busy. Try again shortly.' }); return; }
    const key = req.params.address.toLowerCase(); activeAnswers++;
    // `more`: the owner goes on with another question. The rebuild then waits until they stop, or for the daily one.
    const { more, ...input } = (req.body ?? {}) as { more?: unknown }; let draft: string | null = null;
    try { draft = await walletMonths.answer(key, input, await gate.isOwner(req, key)); }
    catch (error) { res.status(error instanceof AnswerError ? error.status : 503).json({ error: error instanceof AnswerError ? error.message : 'Nothing was saved, because the storage did not answer. Try again in a few minutes.' }); return; }
    finally { activeAnswers--; }
    // Saved. A rebuild that can't start now is no error: the next daily one reads the same file.
    if (more === true) { res.json({ saved: true, rebuild: 'later', ...(draft ? { draft } : {}) }); return; }
    const rebuild = await startRebuild(key, true).catch(() => 'next-daily' as const);
    res.json({ saved: true, rebuild, requestedAt: lastDispatch.get(key), ...(draft ? { draft } : {}) });
  });
  // "My answers": what was saved, for the signed-in owner only (the gate refuses everyone else), and a change of one answer.
  app.get('/api/wallet-history/:address/answers', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Enter a valid wallet address without extra parameters.' }); return; }
    if (!walletMonths?.myAnswers) { res.status(503).json({ error: 'Answers can’t be read on this server.' }); return; }
    try { res.json(await walletMonths.myAnswers(req.params.address.toLowerCase())); }
    catch { res.status(503).json({ error: 'Your answers could not be read right now. Try again in a few minutes.' }); }
  });
  app.post('/api/wallet-history/:address/answers/change', express.json({ limit: '512kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Check a valid wallet address first.' }); return; }
    if (!walletMonths?.changeAnswer) { res.status(503).json({ error: 'Answers can’t be changed on this server.' }); return; }
    if (activeAnswers >= parameters.server.answerSavesAtOnce) { res.setHeader('Retry-After', '10'); res.status(429).json({ error: 'Nothing was changed, because the server is busy. Try again shortly.' }); return; }
    activeAnswers++;
    // The rebuild that uses it starts when the owner is done with all changes, or at the next daily one.
    try { await walletMonths.changeAnswer(req.params.address.toLowerCase(), req.body); res.json({ saved: true }); }
    catch (error) { res.status(error instanceof AnswerError ? error.status : 503).json({ error: error instanceof AnswerError ? error.message : 'Nothing was changed, because the storage did not answer. Try again in a few minutes.' }); }
    finally { activeAnswers--; }
  });
  // What the signed-in owner chose: who can see History and Alerts. `signOutEverywhere` ends every sign-in of this wallet.
  app.get('/api/wallet-history/:address/access', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { const file = await gate.access(req.params.address); res.json({ visibleTo: file?.visibleTo ?? null, ...(file?.firstSignIn && gate.isSecret(req.params.address) ? { secret: true } : {}) }); } catch (error) { sendSignInError(res, error); }
  });
  app.post('/api/wallet-history/:address/access', express.json({ limit: '1kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { visibleTo, signOutEverywhere } = (req.body ?? {}) as { visibleTo?: unknown; signOutEverywhere?: unknown };
    if (Object.keys(req.body ?? {}).length !== 1 || !(isVisibleTo(visibleTo) || signOutEverywhere === true)) { res.status(400).json({ error: 'Choose who can see this wallet’s History and Alerts.' }); return; }
    try { const file = await gate.save(req.params.address, signOutEverywhere ? { signedOutAt: new Date().toISOString() } : { visibleTo: visibleTo as 'everyone' | 'owner' }); res.json({ visibleTo: file.visibleTo }); }
    catch (error) { sendSignInError(res, error); }
  });
  app.get('/api/wallet-history/:address/draft', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Enter a valid wallet address without extra parameters.' }); return; }
    if (!walletMonths?.draft) { res.status(503).json({ error: 'Drafts can’t be read on this server.' }); return; }
    try { const draft = await walletMonths.draft(req.params.address.toLowerCase()); if (draft) res.json(draft); else res.status(404).json({ error: 'There is no draft any more. Load the page again.' }); }
    catch { res.status(503).json({ error: 'The draft could not be read right now. Try again in a few minutes.' }); }
  });
  app.post('/api/wallet-history/:address/draft', express.json({ limit: '512kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Check a valid wallet address first.' }); return; }
    if (!walletMonths?.keepDraft) { res.status(503).json({ error: 'Drafts can’t be saved on this server.' }); return; }
    if (activeAnswers >= parameters.server.answerSavesAtOnce) { res.setHeader('Retry-After', '10'); res.status(429).json({ error: 'The draft was not saved, because the server is busy. Try again shortly.' }); return; }
    activeAnswers++;
    try { res.json({ savedAt: await walletMonths.keepDraft(req.params.address.toLowerCase(), req.body) }); }
    catch (error) { res.status(error instanceof AnswerError ? error.status : 503).json({ error: error instanceof AnswerError ? error.message : 'The draft was not changed, because the storage did not answer. Try again in a few minutes.' }); }
    finally { activeAnswers--; }
  });
  app.post('/api/wallet-history/:address/extend-history', express.json({ limit: '1kb' }), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!validHistoryWallet(req.params.address) || Object.keys(req.query).length) { res.status(400).json({ error: 'Check a valid wallet address first.' }); return; }
    if (!history) { res.status(503).json({ error: 'Wallet history is not configured on this server.' }); return; }
    const address = getAddress(req.params.address), key = address.toLowerCase();
    try {
      const { wallet } = await history.readWallet(address);
      if (wallet?.address.toLowerCase() !== key) { res.status(409).json({ error: 'Check this wallet in Wallet overview first.' }); return; }
      // `{ "whole": true }`: from the month of the wallet's first transaction. Years of transactions take hours of the daily
      // job, so only for the wallets the owner listed in the server settings.
      if (req.body?.whole === true) {
        if (!privateWalletsFromEnv().has(key)) { res.status(409).json({ error: 'The whole history can be rebuilt only for wallets listed in the server settings.' }); return; }
        const first = await firstTransactionTime(key);
        if (first === null) { res.status(409).json({ error: 'This wallet has no transactions on the networks DeFiMon reads.' }); return; }
        const d = new Date(first * 1000), whole = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
        const saved = await history.extendHistory(address, whole);
        const rebuild = await startRebuild(key);
        res.json({ ...saved, historyFrom: whole, rebuild, requestedAt: lastDispatch.get(key) }); return;
      }
      const now = Date.now(), report = walletMonths ? await walletMonths.months(key).catch(() => null) : null;
      const reportFrom = report ? Date.parse(report.from) : Infinity, schedule = wallet.historySchedule;
      // A wallet without the daily rebuild: the first press turns it on and downloads from the 1st of the previous
      // month (or keeps any earlier months already rebuilt). Later presses add one month each.
      const next = schedule?.enabled ? oneMonthEarlier(Math.min(historyStart(now, schedule), reportFrom), now)
        : Math.min(firstHistoryStart(now), reportFrom, schedule?.historyFrom ? Date.parse(schedule.historyFrom) : Infinity);
      if (next === null) { res.status(409).json({ error: 'History already reaches back the furthest it can (24 months).' }); return; }
      const saved = await history.extendHistory(address, new Date(next).toISOString());
      const rebuild = await startRebuild(key);
      res.json({ ...saved, historyFrom: new Date(next).toISOString(), rebuild, requestedAt: lastDispatch.get(key) });
    } catch { res.status(503).json({ error: 'The extra month could not be saved. Try again.' }); }
  });
  app.get('/api/portfolio/:address', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const network = req.query.chain ?? 'ethereum';
    if (Object.keys(req.query).some(key => key !== 'chain' && key !== 'tokens' && key !== 'initiator' && key !== 'protocols') || (req.query.initiator !== undefined && req.query.initiator !== 'user' && req.query.initiator !== 'monitor') || (!isNetworkId(network) && network !== 'all')) {
      res.status(400).json({ error: 'Choose a supported blockchain: ethereum, plasma, arbitrum, base, bsc, arc, monad, avalanche, hyperevm, robinhood, polygon, optimism, or all.' }); return;
    }
    // Position-only reading for the alert monitor (initiator=monitor, one network): only the listed lending protocols.
    let protocolsOnly: string[] | undefined;
    if (req.query.protocols !== undefined) {
      const ids = typeof req.query.protocols === 'string' ? [...new Set(req.query.protocols.split(','))] : [];
      if (req.query.initiator !== 'monitor' || network === 'all' || !isNetworkId(network) || !ids.length || ids.length > 20 || ids.some(id => !networks[network].protocolIds.includes(id as never))) {
        res.status(400).json({ error: 'Position-only readings need initiator=monitor, one network and that network\'s protocol IDs.' }); return;
      }
      protocolsOnly = ids;
    }
    const extraTokens: ExtraTokens = {};
    if (req.query.tokens !== undefined) {
      if (typeof req.query.tokens !== 'string' || req.query.tokens.length > 2000) { res.status(400).json({ error: 'Add no more than 20 token contracts per search.' }); return; }
      const entries = req.query.tokens ? req.query.tokens.split(',') : [];
      if (entries.length > 20) { res.status(400).json({ error: 'Add no more than 20 token contracts per search.' }); return; }
      for (const entry of entries) {
        const [chain, token, extra] = entry.split(':');
        if (!isNetworkId(chain) || extra !== undefined || !isAddress(token ?? '', { strict: false }) || /^0x0{40}$/i.test(token)) {
          res.status(400).json({ error: 'Each added token needs an Ethereum, Plasma, Arbitrum, Base or Binance Smart Chain network and a valid token contract address.' }); return;
        }
        const address = getAddress(token.toLowerCase());
        extraTokens[chain] = [...new Set([...(extraTokens[chain] ?? []), address])];
      }
    }
    if (!isAddress(req.params.address, { strict: true }) || /^0x0{40}$/i.test(req.params.address)) {
      res.status(400).json({ error: 'Enter a valid wallet address (0x followed by 40 characters). The zero address is not a wallet.' }); return;
    }
    if (active >= parameters.server.walletChecksAtOnce) { res.setHeader('Retry-After', '10'); res.status(429).json({ error: 'The monitor is busy. Please try again shortly.' }); return; }
    active++;
    // The alert monitor (initiator=monitor) only reads: it does not count as a wallet check and saves no Cookbook or test-case data.
    const monitor = req.query.initiator === 'monitor';
    const historySnapshot = monitor ? undefined : history?.recordCheck(getAddress(req.params.address), testScriptSource(req.headers) ?? (req.query.initiator === 'user' ? 'web' : 'other')).catch(() => ({ wallet: null, persistence: { mode: dataFiles ? 'drive' as const : 'local' as const, synced: false, message: 'Wallet history could not be loaded or saved. Existing records have not been replaced.' } }));
    try {
      const rewardsSnapshot = cookbook && !monitor ? rewardsFor(getAddress(req.params.address)) : null;
      const portfolio = network === 'all' ? await getCombinedPortfolio(req.params.address as Address, load, extraTokens, loadHyperliquid, loadExchanges, loadBadDays) : protocolsOnly ? await load(req.params.address as Address, network, extraTokens, { protocols: protocolsOnly }) : await load(req.params.address as Address, network, extraTokens);
      if (cookbook && !monitor) {
        try { await cookbook.record(applyMerklApr(portfolio, await rewardsSnapshot).portfolio); }
        catch { res.setHeader('X-Cookbook-Save', 'unavailable'); }
      }
      if (testCases && !monitor) {
        try { await testCases.record(portfolio); }
        catch { res.setHeader('X-Test-Cases-Save', 'unavailable'); }
      }
      if (!monitor && !protocolsOnly && !testScriptSource(req.headers) && !gate.isSecret(req.params.address)) usage.portfolio(portfolio);
      const saved = await historySnapshot;
      res.json(saved ? { ...portfolio, walletHistory: await shownTo(req, req.params.address, saved) } : portfolio);
    }
    catch {
      if (network === 'all') { res.status(503).json({ error: 'Could not complete the wallet lookup. Please refresh and try again.' }); return; }
      const config = networks[network];
      res.status(503).json({ error: process.env[config.rpcVariable] || config.defaultRpc ? `${config.name} data is unavailable. Check the server’s mainnet provider connection and try again.` : `Live data needs an ${config.name} provider connection. Set ${config.rpcVariable} on the server; no wallet connection is needed.` });
    } finally { await historySnapshot; active--; }
  });
  return app;
}
