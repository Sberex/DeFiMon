/** Read-only, resumable inventory. Never calls portfolio endpoints or writes token config. */
import 'dotenv/config';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { parseAbi, type Address } from 'viem';
import { networkOrder, networkNames, networkExplorers } from '../src/networks.js';
import type { NetworkId } from '../src/types.js';
import { networks } from '../server/networks.js';
import { makeClient, type ChainClient } from '../server/rpc.js';
import { parseTokenRegistry } from '../server/token-registry.js';
import { parsePendleRegistry } from '../server/pendle-registry.js';
import { aaveLiquidity, compoundLiquidity, v4Liquidity, liquidityQuote, minimum, remaining } from '../server/market-liquidity.js';
import { walletPrices } from '../server/wallet-prices.js';
import { normalizeMarketToken } from '../server/market-tokens.js';
import { aaveV4Deployment } from '../server/deployments/aave-v4.js';
import { aaveV4SpokeAbi, aaveV4OracleAbi } from '../server/abis/aave-v4.js';
import { AAVE_HORIZON } from '../server/deployments/aave-horizon.js';
import { SPARK_LEND, sparkIsolatedMarkets } from '../server/deployments/spark.js';
import { eulerDeployments } from '../server/deployments/euler.js';
import { eulerFactoryAbi, eulerVaultAbi, eulerOracleConfigAbi, eulerOracleAbi } from '../server/abis/euler.js';
import { resolveEulerCap } from '../server/euler.js';
import { fluidMarketAbi } from '../server/abis/fluid-markets.js';
import { fluidMarketLiquidity } from '../server/fluid-market-liquidity.js';
import { CURVE_FACTORIES, CURVE_DISABLED_CONTROLLERS } from '../server/deployments/curve-llamalend.js';
import { createCurveReader } from '../server/curve-llamalend.js';
import { listaCatalog } from '../server/lista.js';
import { listaDeployments } from '../server/deployments/lista.js';
import { morphoCoreAbi } from '../server/abis/morpho.js';
import { createMorphoRates } from '../server/morpho-rates.js';

const zero = /^0x0{40}$/i;
const valid = (s: unknown): s is Address => typeof s === 'string' && /^0x[0-9a-f]{40}$/i.test(s) && !zero.test(s);
const stringify = (v: unknown) => JSON.stringify(v, (_, x) => typeof x === 'bigint' ? String(x) : x, 2) + '\n';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
export const qualifiesLiquidity = (amount: unknown, price: unknown): boolean => typeof amount === 'number' && Number.isFinite(amount) && amount >= 0 && typeof price === 'number' && Number.isFinite(price) && price > 0 && Number.isFinite(amount * price) && amount * price > 1000;
/** Include every explicitly identified token, including remote accounting/redemption assets. */
export function pendleIdentityIndex(registry: unknown): Set<string> {
  const result = new Set<string>();
  function visit(v: any, inheritedChain?: number) {
    if (!v || typeof v !== 'object') return;
    const chain = Number.isInteger(v.chainId) ? v.chainId : inheritedChain;
    if (chain !== undefined) {
      if (valid(v.address)) result.add(`${chain}:${v.address.toLowerCase()}`);
      if (valid(v.yieldToken)) result.add(`${chain}:${v.yieldToken.toLowerCase()}`);
      if (Array.isArray(v.redemptionAssets)) for (const address of v.redemptionAssets) if (valid(address)) result.add(`${chain}:${address.toLowerCase()}`);
    }
    for (const child of Object.values(v)) if (child && typeof child === 'object') visit(child, chain);
  }
  visit(parsePendleRegistry(registry)); return result;
}
const erc20 = parseAbi(['function name() view returns(string)', 'function symbol() view returns(string)', 'function decimals() view returns(uint8)', 'function asset() view returns(address)']);
const aave = parseAbi([
  'function getPool() view returns(address)', 'function getPoolDataProvider() view returns(address)', 'function getPriceOracle() view returns(address)',
  'function getAllReservesTokens() view returns((string symbol,address tokenAddress)[])',
  'function getReserveConfigurationData(address) view returns(uint256,uint256,uint256,uint256,uint256,bool,bool,bool,bool,bool)',
  'function getReserveData(address) view returns(uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint40)',
  'function getConfiguration(address) view returns((uint256 data))', 'function BASE_CURRENCY_UNIT() view returns(uint256)',
  'function getAssetPrice(address) view returns(uint256)', 'function getSourceOfAsset(address) view returns(address)',
]);
const comet = parseAbi([
  'function baseToken() view returns(address)', 'function baseTokenPriceFeed() view returns(address)', 'function getPrice(address) view returns(uint256)',
  'function isSupplyPaused() view returns(bool)', 'function isWithdrawPaused() view returns(bool)', 'function numAssets() view returns(uint8)',
  'function getAssetInfo(uint8) view returns((uint8 offset,address asset,address priceFeed,uint64 scale,uint64 borrowCollateralFactor,uint64 liquidateCollateralFactor,uint64 liquidationFactor,uint128 supplyCap))',
]);
const nav = parseAbi(['function price() view returns(uint256)']);
const access = parseAbi(['function paused() view returns(bool)', 'function brokers(bytes32) view returns(address)', 'function getWhiteList(bytes32) view returns(address[])']);
type Row = { protocol: string; marketId: string; marketUrl?: string; collateral: string; loanToken: string; liquidity: any; priceOracle: any; loanPrice?: { usd: number; source: any }; [key: string]: any };
type Job = { network: NetworkId; protocol: string };
type JobResult = { network: NetworkId; protocol: string; blockNumber: string; blockTimestamp: number; status: string; enumeratedMarkets: number; excludedKnownCollateral: number; excludedNonBorrowingOrInactive: number; warnings: string[]; rows: Row[] };
async function pool<T>(items: T[], fn: (item: T) => Promise<void>, onError: (item: T) => void, workers = 4) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, async () => { while (next < items.length) { const item = items[next++]; try { await fn(item); } catch { onError(item); } } }));
}
class Context {
  cache = new Map<string, Promise<any>>();
  constructor(public client: ChainClient, public network: NetworkId, public block: bigint, public known: (address: string) => boolean, public result: JobResult) {}
  read(address: string, abi: any, functionName: string, args: any[] = []): Promise<any> {
    if (!valid(address)) return Promise.reject(Error('Invalid contract identity'));
    const key = stringify([address.toLowerCase(), functionName, args]);
    if (!this.cache.has(key)) this.cache.set(key, this.client.readContract({ address: address as Address, abi, functionName, args, blockNumber: this.block } as any).catch(e => { this.cache.delete(key); throw e; }));
    return this.cache.get(key)!;
  }
  async metadata(address: string) {
    const [name, symbol, decimals] = await Promise.all(['name', 'symbol', 'decimals'].map(f => this.read(address, erc20, f)));
    if (typeof name !== 'string' || !name.trim() || name.length > 256 || typeof symbol !== 'string' || !symbol.trim() || symbol.length > 128 || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw Error('Invalid token metadata');
    return { name, symbol, decimals };
  }
  warn(message: string) { if (!this.result.warnings.includes(message)) this.result.warnings.push(message); }
  async each<T>(items: T[], fn: (item: T) => Promise<void>, label = 'market') {
    await pool(items, fn, () => this.warn(`Some ${label} reads failed; these entries remain unverified.`));
  }
  missing(address: string) { if (!valid(address)) throw Error('Invalid collateral'); if (this.known(address)) { this.result.excludedKnownCollateral++; return false; } return true; }
  add(row: Row) {
    if (!valid(row.collateral) || !valid(row.loanToken) || row.liquidity && row.liquidity.token.toLowerCase() !== row.loanToken.toLowerCase()) throw Error('Invalid market token identity');
    this.result.rows.push({ ...row, collateral: row.collateral.toLowerCase(), loanToken: row.loanToken.toLowerCase() });
  }
}
async function scanAave(c: Context, provider: Address, virtual = true) {
  const [data, address, oracle] = await Promise.all(['getPoolDataProvider', 'getPool', 'getPriceOracle'].map(f => c.read(provider, aave, f)));
  const unit = await c.read(oracle, aave, 'BASE_CURRENCY_UNIT'); if (unit <= 0n) throw Error('Invalid oracle unit');
  const catalog: any[] = await c.read(data, aave, 'getAllReservesTokens');
  const reserves: any[] = []; c.result.enumeratedMarkets = catalog.length;
  await c.each(catalog, async r => {
    const [config, bits] = await Promise.all([c.read(data, aave, 'getReserveConfigurationData', [r.tokenAddress]), c.read(address, aave, 'getConfiguration', [r.tokenAddress])]);
    if (!config[8] || config[9] || bits.data & (1n << 60n)) { c.result.excludedNonBorrowingOrInactive++; return; }
    reserves.push({ address: r.tokenAddress, config, bits: bits.data });
  }, 'reserve configuration');
  const loans: any[] = [];
  await c.each(reserves.filter(r => r.config[6]), async r => {
    const rates = await c.read(data, aave, 'getReserveData', [r.address]);
    const [liquidity, raw] = await Promise.all([aaveLiquidity(c.client, data, address, r.address, r.bits, Number(r.config[0]), rates[3] + rates[4], c.block, virtual), c.read(oracle, aave, 'getAssetPrice', [r.address])]);
    if (!liquidity) c.warn('Some available borrowing balances could not be verified.');
    if (raw <= 0n) throw Error('Unknown loan USD price');
    loans.push({ ...r, liquidity, loanPrice: { usd: Number(raw) / Number(unit), source: { address: oracle, function: 'getAssetPrice', arguments: [r.address], raw, unit, blockNumber: String(c.block) } } });
  }, 'borrow reserve');
  await c.each(reserves.filter(r => r.config[5] || r.config[2] > 0n), async r => {
    if (!c.missing(r.address)) return;
    const [raw, source] = await Promise.all([c.read(oracle, aave, 'getAssetPrice', [r.address]), c.read(oracle, aave, 'getSourceOfAsset', [r.address]).catch(() => null)]);
    for (const b of loans) {
      if (((r.bits >> 212n) & ((1n << 40n) - 1n)) !== 0n && (b.bits & (1n << 61n)) === 0n) continue;
      c.add({ protocol: c.result.protocol, marketId: address.toLowerCase(), collateral: r.address, loanToken: b.address, liquidity: b.liquidity, loanPrice: b.loanPrice, lltv: Number(r.config[2]) / 10000, priceOracle: { address: oracle, kind: 'aave-usd-oracle', sourceAddress: source, function: 'getAssetPrice', arguments: [r.address], raw, unit, usd: Number(raw) / Number(unit), status: raw > 0n ? 'verified' : 'unavailable' }, constraints: 'Standard active collateral configuration. Isolation debt allowlist applied; eMode, siloed borrowing, collateral caps and account restrictions may limit entry.' });
    }
  });
}
async function scanV4(c: Context) {
  const deployment = aaveV4Deployment(c.network); c.result.enumeratedMarkets = deployment.spokes.length;
  await c.each([...deployment.spokes], async market => {
    const [count, oracle] = await Promise.all([c.read(market.address, aaveV4SpokeAbi, 'getReserveCount'), c.read(market.address, aaveV4SpokeAbi, 'ORACLE')]);
    if (count > 1000n) throw Error('Unexpected reserve count');
    const decimals = await c.read(oracle, aaveV4OracleAbi, 'decimals'); const reserves: any[] = [];
    await c.each(Array.from({ length: Number(count) }, (_, i) => BigInt(i)), async id => { const r = await c.read(market.address, aaveV4SpokeAbi, 'getReserve', [id]); if ((r.flags & 3) === 0) reserves.push({ id, ...r }); }, 'Spoke reserve');
    const supplies: any[] = [];
    await c.each(reserves, async r => { const config = await c.read(market.address, aaveV4SpokeAbi, 'getDynamicReserveConfig', [r.id, r.dynamicConfigKey]); if (config.collateralFactor > 0 && c.missing(r.underlying)) supplies.push({ ...r, config }); });
    if (!supplies.length) return;
    const loans: any[] = [];
    await c.each(reserves.filter(r => (r.flags & 4) !== 0), async r => {
      const [liquidity, raw] = await Promise.all([v4Liquidity(c.client, r.hub, BigInt(r.assetId), market.address, r.underlying, c.block), c.read(oracle, aaveV4OracleAbi, 'getReservePrice', [r.id])]);
      if (!liquidity) c.warn('Some Aave v4 draw-cap/liquidity reads failed.');
      if (raw <= 0n) throw Error('Unknown loan price');
      loans.push({ ...r, liquidity, loanPrice: { usd: Number(raw) / 10 ** decimals, source: { address: oracle, function: 'getReservePrice', arguments: [r.id], raw, decimals } } });
    });
    for (const s of supplies) {
      const raw = await c.read(oracle, aaveV4OracleAbi, 'getReservePrice', [s.id]);
      for (const b of loans) c.add({ protocol: 'aave-v4', marketId: market.address.toLowerCase(), marketLabel: market.label, collateral: s.underlying, loanToken: b.underlying, liquidity: b.liquidity, loanPrice: b.loanPrice, lltv: s.config.collateralFactor / 10000, reserveId: String(s.id), hub: s.hub, hubAssetId: s.assetId, priceOracle: { address: oracle, kind: 'aave-v4-reserve-usd', function: 'getReservePrice', arguments: [s.id], raw, decimals, usd: Number(raw) / 10 ** decimals, status: raw > 0n ? 'verified' : 'unavailable' }, constraints: 'Spoke active/non-halted Hub liquidity and remaining draw cap, including deficit; wallet collateral/risk-premium restrictions remain separate.' });
    }
  }, 'Spoke');
}
async function scanCompound(c: Context) {
  const markets = networks[c.network].compoundMarkets; c.result.enumeratedMarkets = markets.length;
  await c.each(markets, async market => {
    const [base, feed, count, pausedSupply, pausedBorrow] = await Promise.all(['baseToken', 'baseTokenPriceFeed', 'numAssets', 'isSupplyPaused', 'isWithdrawPaused'].map(f => c.read(market.address, comet, f)));
    if (pausedSupply || pausedBorrow) { c.result.excludedNonBorrowingOrInactive++; return; }
    const [liquidity, raw] = await Promise.all([compoundLiquidity(c.client, market.address, base, c.block), c.read(market.address, comet, 'getPrice', [feed])]);
    if (!liquidity || raw <= 0n) throw Error('Unknown Comet liquidity');
    await c.each(Array.from({ length: count }, (_, i) => i), async i => {
      const s = await c.read(market.address, comet, 'getAssetInfo', [i]); if (!s.borrowCollateralFactor || !s.supplyCap || !c.missing(s.asset)) return;
      const price = await c.read(market.address, comet, 'getPrice', [s.priceFeed]);
      c.add({ protocol: 'compound', marketId: market.address.toLowerCase(), marketLabel: market.label, collateral: s.asset, loanToken: base, liquidity, loanPrice: { usd: Number(raw) / 1e8, source: { address: feed, via: market.address, function: 'getPrice', arguments: [feed], raw, decimals: 8 } }, lltv: Number(s.liquidateCollateralFactor) / 1e18, priceOracle: { address: s.priceFeed, via: market.address, kind: 'comet-usd-price-feed', function: 'getPrice', arguments: [s.priceFeed], raw: price, decimals: 8, usd: Number(price) / 1e8, status: price > 0n ? 'verified' : 'unavailable' } });
    });
  });
}
async function scanFluid(c: Context) {
  const resolver = networks[c.network].fluid.vault;
  const addresses: Address[] = await c.read(resolver, fluidMarketAbi, 'getAllVaultsAddresses'); c.result.enumeratedMarkets = addresses.length;
  await c.each(addresses, async address => {
    const v = await c.read(resolver, fluidMarketAbi, 'getVaultEntireData', [address]);
    if (v.vault.toLowerCase() !== address.toLowerCase()) throw Error('Wrong vault');
    if (!v.configs.collateralFactor) { c.result.excludedNonBorrowingOrInactive++; return; }
    const basket = [v.constantVariables.supplyToken.token0, ...(v.isSmartCol ? [v.constantVariables.supplyToken.token1] : [])].map(a => normalizeMarketToken(a, c.network));
    const missing = basket.filter(a => c.missing(a)); if (!missing.length) return;
    const debts = [v.constantVariables.borrowToken.token0, ...(v.isSmartDebt ? [v.constantVariables.borrowToken.token1] : [])].map(a => normalizeMarketToken(a, c.network));
    const liquidities = await fluidMarketLiquidity(c.client, c.network, c.block, v);
    for (const collateral of missing) for (const loanToken of debts) c.add({ protocol: 'fluid', marketId: address.toLowerCase(), marketLabel: `Vault ${v.constantVariables.vaultId}`, marketUrl: `https://fluid.io/${networks[c.network].id}/borrowing/vaults/${v.constantVariables.vaultId}`, collateral, loanToken, liquidity: liquidities.get(loanToken) ?? null, requiredCollateral: basket, requiredDebt: debts, smartCollateral: v.isSmartCol, smartDebt: v.isSmartDebt, lltv: v.configs.liquidationThreshold / 10000, priceOracle: { address: v.configs.oracle, kind: v.isSmartCol || v.isSmartDebt ? 'fluid-basket-exchange-rate' : 'fluid-collateral-debt-exchange-rate', resolver, function: 'getVaultEntireData', arguments: [address], operatePriceRaw: v.configs.oraclePriceOperate, liquidationPriceRaw: v.configs.oraclePriceLiquidate, status: v.configs.oraclePriceOperate > 0n ? 'verified' : 'unavailable', note: 'Native market oracle reference, not an intrinsic-yield source or necessarily a single-token USD feed. Smart vaults value the complete baskets.' }, constraints: 'Resolver borrowable headroom; smart debt requires borrowing the full debt basket. Liquidity is a per-token proportional amount, never a sum of individual debt alternatives.' });
  });
}
async function scanCurve(c: Context) {
  const reader = createCurveReader(c.client, c.network, c.block), catalog = await reader.catalog(); c.result.enumeratedMarkets = catalog.markets.length;
  if (!catalog.complete) c.warn('Curve factory catalog is incomplete.');
  await c.each(catalog.markets, async m => {
    if (CURVE_DISABLED_CONTROLLERS.has(`${c.network}:${m.controller}`)) { c.result.excludedNonBorrowingOrInactive++; return; }
    if (!c.missing(m.collateral)) return;
    const q = await reader.quote(m);
    c.add({ protocol: 'curve-llamalend', marketId: m.controller, collateral: m.collateral, loanToken: m.borrowed, liquidity: q.liquidity, version: m.version, factory: m.factory, vault: m.vault, priceOracle: { address: m.amm, kind: 'curve-llamma-collateral-loan-oracle', function: 'price_oracle', arguments: [], decimals: 18, quoteToken: m.borrowed, quotePerCollateral: q.price, status: 'verified' }, constraints: 'Borrowable cash less reserved admin fees, limited by borrow cap. Legacy-v1 recommendation age filters are not applied to this inventory; disabled controllers are excluded. LLAMMA band mechanics still apply.' });
  });
}
async function scanEuler(c: Context) {
  const d = eulerDeployments[c.network]; if (!d) throw Error('Unsupported Euler');
  const length: bigint = await c.read(d.eVaultFactory, eulerFactoryAbi, 'getProxyListLength');
  if (length > 100_000n) throw Error('Unreasonable factory size');
  const vaults: Address[] = []; c.result.enumeratedMarkets = Number(length);
  for (let start = 0n; start < length; start += 200n) {
    const end = minimum(start + 200n, length), page: Address[] = await c.read(d.eVaultFactory, eulerFactoryAbi, 'getProxyListSlice', [start, end]);
    if (page.length !== Number(end - start)) throw Error('Incomplete Euler page'); vaults.push(...page);
  }
  if (new Set(vaults.map(v => v.toLowerCase())).size !== vaults.length) throw Error('Duplicate factory entries');
  const basics = new Map<string, any>();
  const chunks = Array.from({ length: Math.ceil(vaults.length / 50) }, (_, i) => vaults.slice(i * 50, (i + 1) * 50));
  await c.each(chunks, async chunk => {
    const fields = ['asset', 'cash', 'LTVList'] as const;
    const rows = await c.client.multicall({ contracts: chunk.flatMap(address => fields.map(functionName => ({ address, abi: eulerVaultAbi, functionName }))), blockNumber: c.block, allowFailure: true, batchSize: 4096 });
    if (rows.length !== chunk.length * fields.length) throw Error('Incomplete batch');
    chunk.forEach((address, i) => { const [asset, cash, list] = rows.slice(i * fields.length, (i + 1) * fields.length); if ([asset, cash, list].some(r => r.status !== 'success')) { c.warn('Some Euler vault assets/cash/collateral lists could not be read.'); return; } basics.set(address.toLowerCase(), { asset: (asset as any).result, cash: (cash as any).result, list: (list as any).result }); });
  }, 'Euler factory vault batch');
  console.log(`Euler ${c.network}: enumerated ${vaults.length}, metadata ${basics.size}`);
  await c.each(vaults.filter(v => { const b = basics.get(v.toLowerCase()); return b && b.cash > 0n && b.list.length; }), async debt => {
    const b = basics.get(debt.toLowerCase())!; const missing: { vault: Address; asset: Address; form: 'direct-token' | 'vault-share' }[] = [];
    for (const vault of b.list as Address[]) {
      try {
        if (!await c.read(debt, eulerVaultAbi, 'LTVBorrow', [vault])) continue; // Historical LTVList entries can be disabled.
        if (c.known(vault)) { c.result.excludedKnownCollateral++; continue; }
        const underlying = basics.get(vault.toLowerCase())?.asset ?? await c.read(vault, erc20, 'asset').catch(() => null);
        const asset = underlying ?? vault;
        if (!underlying) await c.metadata(vault); // Euler can accept a direct ERC-20, not only an EVK receipt.
        if (c.missing(asset)) missing.push({ vault, asset, form: underlying ? 'vault-share' : 'direct-token' });
      } catch { c.warn(`Accepted Euler collateral identity could not be verified: ${vault.toLowerCase()}`); }
    }
    if (!missing.length) return;
    const [evc, hooks, caps, borrows, oracle, unit] = await Promise.all([
      c.read(debt, eulerVaultAbi, 'EVC'), c.read(debt, eulerVaultAbi, 'hookConfig'), c.read(debt, eulerVaultAbi, 'caps'), c.read(debt, eulerVaultAbi, 'totalBorrows'), c.read(debt, eulerOracleConfigAbi, 'oracle'), c.read(debt, eulerOracleConfigAbi, 'unitOfAccount'),
    ]);
    if (evc.toLowerCase() !== d.evc.toLowerCase()) throw Error('Wrong EVC');
    if ((hooks[1] & (1 << 6)) !== 0) { c.result.excludedNonBorrowingOrInactive++; return; }
    const cap = resolveEulerCap(caps[1]), info = await c.metadata(b.asset);
    const liquidity = liquidityQuote(cap === null ? b.cash : minimum(b.cash, remaining(cap, borrows)), info.decimals, info.symbol, b.asset, 'Euler accounted vault cash limited by remaining borrow cap; collateral hooks, caps and wallet restrictions are separate.');
    if (liquidity.amount <= 0) return;
    let fallbackLoanPrice: any;
    if (unit.toLowerCase() === '0x0000000000000000000000000000000000000348') {
      const priceRaw = await c.read(oracle, eulerOracleAbi, 'getQuote', [10n ** BigInt(info.decimals), b.asset, unit]).catch(() => null);
      if (priceRaw !== null && priceRaw > 0n) fallbackLoanPrice = { usd: Number(priceRaw) / 1e18, source: { address: oracle, function: 'getQuote', arguments: [String(10n ** BigInt(info.decimals)), b.asset, unit], raw: priceRaw, unitDecimals: 18, kind: 'native-euler-usd-router', note: 'Used only when the independent display-price reader has no loan-token price. Permissionless factory deployment does not imply oracle endorsement.' } };
    }
    await c.each(missing, async s => {
      const [ltv, threshold] = await Promise.all([c.read(debt, eulerVaultAbi, 'LTVBorrow', [s.vault]), c.read(debt, eulerVaultAbi, 'LTVLiquidation', [s.vault])]);
      if (!ltv) return;
      const shareDecimals = await c.read(s.vault, erc20, 'decimals'); if (shareDecimals > 36) throw Error('Invalid collateral share precision');
      const raw = await c.read(oracle, eulerOracleAbi, 'getQuote', [10n ** BigInt(shareDecimals), s.vault, unit]).catch(() => null);
      c.add({ protocol: 'euler', marketId: debt.toLowerCase(), acceptedCollateral: s.vault.toLowerCase(), collateralForm: s.form, ...(s.form === 'vault-share' ? { collateralVault: s.vault.toLowerCase() } : {}), collateral: s.asset, loanToken: b.asset, liquidity, fallbackLoanPrice, lltv: threshold / 10000, borrowLtv: ltv / 10000, priceOracle: { address: oracle, kind: 'euler-router', function: 'getQuote', arguments: [String(10n ** BigInt(shareDecimals)), s.vault, unit], raw, unitOfAccount: unit, collateralShareDecimals: shareDecimals, status: raw !== null && raw > 0n ? 'verified' : 'unavailable', note: 'Router quote is for one unit of the accepted collateral contract (vault share or direct ERC-20) in the debt vault unit of account. Vault redemption/underlying resolution is separate; this is not automatically a USD or savings NAV feed.' }, factory: d.eVaultFactory });
    });
  }, 'Euler borrowing vault');
}
async function scanIsolated(c: Context, kind: 'lista' | 'spark') {
  const deployment = kind === 'lista' ? listaDeployments[c.network]?.core : networks[c.network].morphoBlue;
  if (!deployment) throw Error('No isolated deployment');
  const catalog = kind === 'lista' ? (await listaCatalog(c.network)).markets : sparkIsolatedMarkets[c.network];
  c.result.enumeratedMarkets += catalog.length;
  if (kind === 'lista' && await c.read(deployment, access, 'paused')) { c.result.excludedNonBorrowingOrInactive += catalog.length; return; }
  const reader = createMorphoRates(c.client, c.block, deployment, kind === 'lista' ? 'MOOLAH' : 'MORPHO');
  await c.each(catalog, async id => {
    const p = await c.read(deployment, morphoCoreAbi, 'idToMarketParams', [id]);
    if (p.lltv === 0n || !valid(p.collateralToken)) return;
    if (!c.missing(p.collateralToken)) return;
    if (kind === 'lista') {
      const [white, broker] = await Promise.all([c.read(deployment, access, 'getWhiteList', [id]), c.read(deployment, access, 'brokers', [id])]);
      if (white.length || !zero.test(broker)) { c.result.excludedNonBorrowingOrInactive++; return; }
    }
    const [q, raw, meta] = await Promise.all([reader.marketQuote(id), kind === 'lista' ? c.read(deployment, morphoCoreAbi, 'getPrice', [p]) : c.read(p.oracle, nav, 'price'), c.metadata(p.loanToken)]);
    const cash = q.state.totalSupplyAssets - q.state.totalBorrowAssets; if (cash < 0n) throw Error('Invalid market accounting');
    c.add({ protocol: kind, marketId: id, core: deployment, collateral: p.collateralToken, loanToken: p.loanToken, liquidity: liquidityQuote(cash, meta.decimals, meta.symbol, p.loanToken, 'Accrued supplied loan assets minus accrued borrowed loan assets; collateral TVL excluded.'), lltv: Number(p.lltv) / 1e18, priceOracle: { address: p.oracle, kind: kind === 'lista' ? 'lista-market-oracle' : 'spark-isolated-morpho-oracle', function: kind === 'lista' ? 'getPrice' : 'price', via: kind === 'lista' ? deployment : undefined, raw, quoteToken: p.loanToken, status: raw > 0n ? 'verified' : 'unavailable', note: 'Collateral/loan market exchange-rate oracle; not an intrinsic savings-rate source.' } });
  });
}
async function run() {
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
  const configText = await readFile('config/token-matches.json', 'utf8'), pendleText = await readFile('analysis/pendle-assets.json', 'utf8');
  const registry = parseTokenRegistry(JSON.parse(configText)), pendle = pendleIdentityIndex(JSON.parse(pendleText));
  const configured = new Set(Object.values(registry).flatMap(t => Object.entries(t.addresses).map(([n, a]) => `${n}:${a!.toLowerCase()}`)));
  const known = (n: NetworkId, a: string) => configured.has(`${n}:${a.toLowerCase()}`) || pendle.has(`${networks[n].id}:${a.toLowerCase()}`);
  const stateDirectory = process.env.COLLATERAL_SCAN_STATE_DIR ?? '/tmp/defimon-protocol-collateral-scan'; await mkdir(stateDirectory, { recursive: true });
  const signature = digest(configText + pendleText + await readFile(new URL(import.meta.url), 'utf8'));
  const resume = process.argv.includes('--resume');
  let state: any = { signature, scanStartedAt: new Date().toISOString(), snapshots: {}, jobs: {} };
  if (resume) { try { state = JSON.parse(await readFile(`${stateDirectory}/state.json`, 'utf8')); if (state.signature !== signature) throw Error('Inputs changed'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('Resume state does not match current config, registry and scanner'); } }
  const save = async () => { await writeFile(`${stateDirectory}/state.json`, stringify(state)); };
  // Serialize checkpoints so parallel jobs cannot overwrite a newer checkpoint.
  let saving = Promise.resolve(); const checkpoint = () => { saving = saving.then(save); return saving; };
  const contexts = new Map<NetworkId, Promise<{ client: ChainClient; block: bigint; timestamp: number }>>();
  const networkContext = (n: NetworkId) => {
    if (!contexts.has(n)) contexts.set(n, (async () => {
      const client = makeClient(n, undefined, undefined, { retryCount: 2 });
      if (await client.getChainId() !== networks[n].id) throw Error('Wrong scan chain');
      const block = state.snapshots[n] ? BigInt(state.snapshots[n].number) : await client.getBlockNumber();
      const snapshot = await client.getBlock({ blockNumber: block });
      state.snapshots[n] = { number: String(block), timestamp: Number(snapshot.timestamp), chainId: networks[n].id }; await checkpoint();
      return { client, block, timestamp: Number(snapshot.timestamp) };
    })());
    return contexts.get(n)!;
  };
  const jobs: Job[] = networkOrder.flatMap(network => networks[network].protocolIds.filter(p => !['morpho', 'sky', 'ethena', 're-protocol', 'axis', '3jane'].includes(p)).map(protocol => ({ network, protocol })));
  for (const network of networkOrder) if (CURVE_FACTORIES[network].length && !jobs.some(j => j.network === network && j.protocol === 'curve-llamalend')) jobs.push({ network, protocol: 'curve-llamalend' });
  jobs.push({ network: 'ethereum', protocol: 'aave-horizon' });
  await pool(jobs.filter(j => !state.jobs[`${j.network}:${j.protocol}`]), async job => {
    const result: JobResult = { ...job, blockNumber: '', blockTimestamp: 0, status: 'ok', enumeratedMarkets: 0, excludedKnownCollateral: 0, excludedNonBorrowingOrInactive: 0, warnings: [], rows: [] };
    const key = `${job.network}:${job.protocol}`; console.log(`Starting ${key}`);
    try {
      const { client, block, timestamp } = await networkContext(job.network); result.blockNumber = String(block); result.blockTimestamp = timestamp;
      const c = new Context(client, job.network, block, a => known(job.network, a), result);
      switch (job.protocol) {
        case 'aave-v3': await scanAave(c, networks[job.network].aaveProvider); break;
        case 'aave-horizon': await scanAave(c, AAVE_HORIZON.provider); break;
        case 'aave-v4': await scanV4(c); break;
        case 'compound': await scanCompound(c); break;
        case 'fluid': await scanFluid(c); break;
        case 'euler': await scanEuler(c); break;
        case 'curve-llamalend': await scanCurve(c); break;
        case 'lista': await scanIsolated(c, 'lista'); break;
        case 'spark': if (job.network === 'ethereum') await scanAave(c, SPARK_LEND.provider, false); await scanIsolated(c, 'spark'); break;
        default: throw Error('Unsupported borrowing reader');
      }
      if (result.warnings.length) result.status = 'partial';
    } catch { result.status = result.rows.length ? 'partial' : 'error'; result.warnings.push('This protocol catalog or network could not be fully read. No claim of complete discovery is made.'); }
    state.jobs[key] = result; await checkpoint();
    console.log(`Completed ${key}: ${result.status}, ${result.enumeratedMarkets} catalog entries, ${result.rows.length} unconfigured-collateral routes, ${result.warnings.length} warnings`);
  }, () => { throw Error('Unexpected scan checkpoint failure'); }, 4);
  const assets = new Map<string, any>(), unknown: any[] = [], networkReports: any[] = [];
  for (const network of networkOrder) {
    const jobResults: JobResult[] = jobs.filter(j => j.network === network).map(j => state.jobs[`${j.network}:${j.protocol}`]);
    const rows: (Row & { blockNumber: string; blockTimestamp: number })[] = jobResults.flatMap(j => j.rows.map(row => ({ ...row, blockNumber: j.blockNumber, blockTimestamp: j.blockTimestamp })));
    const snapshot = state.snapshots[network];
    const metadata = new Map<string, any>(), prices = new Map<string, number>();
    if (rows.length) {
      const { client, block } = await networkContext(network);
      const dummy: JobResult = { network, protocol: 'metadata-prices', blockNumber: String(block), blockTimestamp: snapshot.timestamp, status: 'ok', enumeratedMarkets: 0, excludedKnownCollateral: 0, excludedNonBorrowingOrInactive: 0, warnings: [], rows: [] };
      const c = new Context(client, network, block, a => known(network, a), dummy);
      const addresses = [...new Set(rows.flatMap(r => [r.collateral, r.loanToken]))];
      await c.each(addresses, async address => { metadata.set(address, await c.metadata(address)); }, 'asset metadata');
      const unpriced = [...new Set(rows.filter(r => !r.loanPrice).map(r => r.loanToken))].filter(a => metadata.has(a));
      const batches = Array.from({ length: Math.ceil(unpriced.length / 40) }, (_, i) => unpriced.slice(i * 40, (i + 1) * 40));
      await c.each(batches, async batch => {
        const observed = await walletPrices(client, network, block, batch.map(address => ({ address: address as Address, decimals: metadata.get(address).decimals })));
        for (const [a, p] of observed) if (Number.isFinite(p) && p > 0) prices.set(a.toLowerCase(), p);
      }, 'loan-token USD-price batch');
      if (dummy.warnings.length) networkReports.push({ network, stage: 'metadata-prices', status: 'partial', warnings: dummy.warnings });
    }
    let belowThreshold = 0, qualifyingRoutes = 0;
    const seen = new Set<string>();
    for (const row of rows) {
      if (known(network, row.collateral)) throw Error('Configured collateral leaked into candidate output');
      const key = `${row.protocol}:${row.marketId.toLowerCase()}:${row.acceptedCollateral ?? row.collateralVault ?? row.reserveId ?? ''}:${row.collateral}:${row.loanToken}`;
      if (seen.has(key)) continue; seen.add(key);
      const meta = metadata.get(row.collateral), loan = metadata.get(row.loanToken);
      const selectedPrice = row.loanPrice ?? (prices.has(row.loanToken) ? { usd: prices.get(row.loanToken)!, source: { reader: 'server/wallet-prices.ts:walletPrices', sources: 'Observed Aave oracle / Chainlink registry / DefiLlama current contract-address quote, as available. The exact selected fallback is not exposed by this reader.', collectedAt: new Date().toISOString() } } : row.fallbackLoanPrice);
      const price = selectedPrice?.usd;
      if (!meta || !loan || !row.liquidity || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
        unknown.push({ network, chainId: networks[network].id, ...row, reason: !meta || !loan ? 'Token metadata could not be verified.' : !row.liquidity ? 'Native available borrowing liquidity could not be read.' : 'No observed positive USD price for the loan token. No $1 peg is assumed.' }); continue;
      }
      if (!qualifiesLiquidity(row.liquidity.amount, price)) { belowThreshold++; continue; }
      qualifyingRoutes++;
      const assetKey = `${network}:${row.collateral}`;
      if (!assets.has(assetKey)) assets.set(assetKey, { name: meta.name, symbol: meta.symbol, network, chain: networkNames[network], chainId: networks[network].id, address: row.collateral, decimals: meta.decimals, configMatch: null, pendleRegistryMatch: null, markets: [] });
      const { collateral, loanToken, liquidity, loanPrice, ...details } = row;
      const explorer = networkExplorers[networkNames[network]];
      assets.get(assetKey).markets.push({ ...details, marketUrl: row.marketUrl ?? (row.protocol === 'curve-llamalend' ? `https://www.curve.finance/lend/${network}/markets/${row.marketId}` : row.protocol === 'euler' ? `https://app.euler.finance/vault/${row.marketId}?network=${network}` : row.protocol === 'lista' ? `https://lista.org/lending/market/${network}/${row.marketId}` : row.protocol === 'spark' && /^0x[0-9a-f]{64}$/i.test(row.marketId) ? `https://app.spark.finance/isolated-markets/${network}/${row.marketId}` : `${explorer}/address/${row.marketId}`), loanAsset: { ...loan, address: loanToken, usdPrice: price, priceSource: selectedPrice.source }, availableLiquidity: { ...liquidity, usd: liquidity.amount * price }, priceOracle: { ...row.priceOracle, explorerUrl: valid(row.priceOracle.address) ? `${explorer}/address/${row.priceOracle.address}#readContract` : null } });
    }
    networkReports.push({ network, chain: networkNames[network], chainId: networks[network].id, snapshot, returnedUnknownCollateralRoutes: rows.length, qualifyingRoutes, belowThresholdRoutes: belowThreshold, protocolCoverage: jobResults.map(({ rows, ...rest }) => ({ ...rest, unconfiguredCollateralRoutes: rows.length })) });
  }
  const list = [...assets.values()].sort((a, b) => networkOrder.indexOf(a.network) - networkOrder.indexOf(b.network) || a.symbol.localeCompare(b.symbol) || a.address.localeCompare(b.address));
  for (const a of list) a.markets.sort((x: any, y: any) => y.availableLiquidity.usd - x.availableLiquidity.usd);
  const coverage: JobResult[] = Object.values(state.jobs);
  const output = {
    schemaVersion: 1, generatedAt: new Date().toISOString(), scanStartedAt: state.scanStartedAt,
    scope: { networks: networkOrder, excludedProtocol: 'morpho', protocols: [...new Set(jobs.map(j => j.protocol))], definition: 'All borrowing-capable deployments supported by DeFiMon native catalogs, not every deployment of each brand on every EVM chain. Spark isolated markets are included under Spark; they use Morpho infrastructure but no Morpho protocol-wide discovery is performed.' },
    sources: { tokenConfig: { file: 'config/token-matches.json', sha256: digest(configText) }, pendleRegistry: { file: 'analysis/pendle-assets.json', sha256: digest(pendleText) }, scanner: 'scripts/discover-protocol-missing-collateral.ts' },
    criteria: { minimumAvailableLiquidityUsdExclusive: 1000, identity: 'Exact chain ID + case-insensitive contract. Absent from BOTH token config and all explicit Pendle registry token/LP/accounting/redemption identities.', liquidity: 'Borrowable loan-token liquidity/headroom at a pinned chain block, valued at an observed USD price. Not collateral TVL, total supply, or an assumed stablecoin peg.', availability: 'Active standard collateral/borrowing routes. Known paused, disabled, broker/whitelist-only and custom Euler borrow-hook routes are excluded. Wallet-specific caps/access can still restrict use.' },
    summary: { assets: list.length, qualifyingMarketRoutes: list.reduce((s, a) => s + a.markets.length, 0), distinctMarkets: new Set(list.flatMap(a => a.markets.map((m: any) => `${a.network}:${m.protocol}:${m.marketId.toLowerCase()}`))).size, unavailableCollateralOracleRoutes: list.reduce((s, a) => s + a.markets.filter((m: any) => m.priceOracle.status !== 'verified').length, 0), byNetwork: Object.fromEntries(networkOrder.map(n => [n, list.filter(a => a.network === n).length])), catalogEntriesEnumerated: coverage.reduce((s, j) => s + j.enumeratedMarkets, 0), protocolNetworkJobs: coverage.length, completeJobs: coverage.filter(j => j.status === 'ok').length, partialJobs: coverage.filter(j => j.status === 'partial').length, failedJobs: coverage.filter(j => j.status === 'error').length, marketsWithUnknownUsdLiquidity: unknown.length, completeWithinConfiguredScope: coverage.every(j => j.status === 'ok') && unknown.length === 0 && list.every(a => a.markets.every((m: any) => m.priceOracle.status === 'verified')) },
    networks: networkReports,
    nonApplicableProtocols: [ { protocol: 'Ethena', reason: 'Staking and locking products have no collateralized borrowing market or available loan liquidity.' }, { protocol: 'Sky', reason: 'Supported earn products are deposits/rewards, with no collateralized borrowing market or available loan liquidity.' }, { protocol: 'Pendle', reason: 'PT/YT/SY/LP products have no collateralized borrowing market. Registry identities are used as exclusions.' }, { protocol: 'Uniswap v2/v3/v4', reason: 'AMM pool reserves are trading liquidity, not borrowable loan liquidity. LP tokens accepted as collateral elsewhere remain eligible if absent from both registries.' } ],
    notes: [ 'Findings are read-only and do not add tokens to configuration or update the Pendle registry.', 'Euler factory pagination has no dashboard 4096-vault truncation. Individual RPC/catalog failures are reported, never treated as empty.', 'Market oracle references can be collateral/loan ratios, basket or vault-share quotes; they are not verified 30-day intrinsic-rate sources.', 'Multiple rows can share the same market and loan liquidity; they are alternative collateral/debt routes and must not be summed.', 'Metadata, interest rates or wallet suitability are not guessed. Unknown USD liquidity is listed separately and never passes the $1000 threshold.' ],
    assets: list, marketsWithUnknownUsdLiquidity: unknown,
  };
  await writeFile('analysis/non-morpho-missing-collateral.json', stringify(output));
  console.log(stringify(output.summary));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().catch(() => { console.error('Collateral inventory failed. Check sanitized checkpoints; no token configuration was changed.'); process.exitCode = 1; });
