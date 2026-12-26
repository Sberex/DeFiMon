import { fetchAvalancheMorphoDiscovery } from '../morpho-native-avalanche.js';
import { decodeFunctionResult, encodeAbiParameters, encodeFunctionData, formatUnits, keccak256, parseAbiParameters, type Address, type Hex } from 'viem';
import type { Asset, Position, ProtocolResult, NetworkId, InterestRate } from '../../src/types.js';
import type { ChainClient } from '../rpc.js';
import { MorphoDiscoveryUnavailable } from '../morpho-errors.js';
import { createMorphoRates } from '../morpho-rates.js';
import { fetchMorphoPortfolioDiscovery } from '../morpho-associated-vaults.js';
import { rate, weightedRate } from '../rates.js';
import { networks } from '../networks.js';
import { riskLevel } from '../risk.js';
import { createCoverTest, isFull, PAID_BACK, vaultCover } from '../covered-part.js';
import type { CoveredDeposit } from '../../src/covered-part.js';
import { type MorphoDiscovery, type MorphoMarketRef, type MorphoToken, type MorphoVaultRef } from '../morpho-discovery.js';
import { morphoCoreAbi as coreAbi, morphoFactoryAbi as factoryAbi, morphoMulticallAbi as multiAbi, morphoOracleAbi as oracleAbi, morphoVaultAbi as vaultAbi } from '../abis/morpho.js';
export const MORPHO_COVERAGE = 'Ethereum Morpho Blue direct markets, vault V1/V2 deposits, and associated creator/curator/owner vaults including zero deposits. New positions may take time to appear in Morpho’s lookup service. Excludes legacy Optimizers and linked accounts.';
const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
const ZERO = '0x0000000000000000000000000000000000000000';
const WAD = 10n ** 18n;
const ORACLE_SCALE = 10n ** 36n;
const units = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export function morphoSharesToAssets(shares: bigint, totalAssets: bigint, totalShares: bigint, roundUp = false): bigint {
  const numerator = shares * (totalAssets + 1n);
  const denominator = totalShares + 1_000_000n;
  return roundUp ? (numerator + denominator - 1n) / denominator : numerator / denominator;
}
export function morphoHealth(collateral: bigint, borrowAssets: bigint, price: bigint | null, lltv: bigint): number | null {
  if (borrowAssets === 0n || price === null) return null;
  // Match Morpho._isHealthy: two separate floor divisions, debt already rounded up.
  const maxBorrow = (collateral * price / ORACLE_SCALE) * lltv / WAD;
  return Number(maxBorrow) / Number(borrowAssets);
}
async function mapLimited<T, R>(items: readonly T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await read(items[i]); }
  }));
  return out;
}
function unknown(id: string, label: string): Position {
  return { id, label, suppliedUsd: null, debtUsd: null, healthFactor: null, risk: 'unknown', assets: [], notes: ['This position could not be verified. Its balances and risk are unknown, not zero.'] };
}
function total(assets: Asset[], side: 'supplied' | 'borrowed') {
  if (assets.some(a => a[side] > 0 && a.priceUsd === null)) return null;
  return assets.reduce((sum, a) => sum + a[side] * (a.priceUsd ?? 0), 0);
}
interface Counted { supplied: number; uncovered?: number; supplyRate: InterestRate; covered?: CoveredDeposit }
/** The part of a claim that is net value, and its rate: interest that can't be paid is not income (Manifest rules 88 and 89). `part` is undefined when nothing pointed to a loss. */
export function counted(claim: number, symbol: string, part: number | null | undefined, paper: InterestRate): Counted {
  if (part === undefined) return { supplied: claim, supplyRate: paper };
  if (part !== null && part >= PAID_BACK) return { supplied: claim, supplyRate: paper, covered: { part: 1, claim, symbol, paperApr: paper.apr } };
  const covered = { part, claim, symbol, paperApr: paper.apr }, supplyRate = rate(0, 'The borrowers of this market cannot pay all of its loans back, so the interest it shows is not counted.');
  // An unknown part keeps the claim in sight. Its dollar value is Unknown.
  return part === null ? { supplied: claim, supplyRate, covered } : { supplied: claim * part, uncovered: claim * (1 - part), supplyRate, covered };
}
export async function readMorpho(client: ChainClient, wallet: Address, blockNumber: bigint, discover?: (wallet: Address) => Promise<MorphoDiscovery>, network: NetworkId = 'ethereum', options?: { core: Address; family: 'lista'; legacyVaults?: { address: Address; asset: Address }[]; readBorrow?: (id: Hex, params: { loanToken: Address; collateralToken: Address }) => Promise<{ debt: bigint; borrowRate: InterestRate } | null> }, coverTest?: ReturnType<typeof createCoverTest>): Promise<ProtocolResult> {
  const deployment = networks[network];
  if (!(options?.core ?? deployment.morphoBlue)) throw new Error('Unsupported Morpho network');
  const morphoBlue = options?.core ?? deployment.morphoBlue!;
  const discovery = await (discover ? discover(wallet) : network === 'avalanche' ? fetchAvalancheMorphoDiscovery(client, wallet, blockNumber) : fetchMorphoPortfolioDiscovery(wallet, fetch, network));
  if (!discovery.successfulFamilies) throw new MorphoDiscoveryUnavailable(discovery.failures ?? []);
  const warnings = new Set(discovery.warnings);
  const interest = createMorphoRates(client, blockNumber, morphoBlue, options?.family === 'lista' ? 'MOOLAH' : 'MORPHO');
  // Lista has no list of a market's loans, so only the upper limit is known there.
  const cover = coverTest ?? createCoverTest(client, network, blockNumber, morphoBlue, options?.family === 'lista' ? { loansOf: async () => null, listed: async () => false } : {});
  const metadata = new Map<string, Promise<{ symbol: string; decimals: number }>>();
  async function token(t: MorphoToken) {
    const key = t.address.toLowerCase();
    if (!metadata.has(key)) metadata.set(key, (async () => {
      const [symbol, decimals] = await Promise.all([
        client.readContract({ address: t.address, abi: vaultAbi, functionName: 'symbol', blockNumber }),
        client.readContract({ address: t.address, abi: vaultAbi, functionName: 'decimals', blockNumber }),
      ]);
      if (decimals > 36) throw new Error('Unsupported token precision');
      return { symbol, decimals };
    })());
    const actual = await metadata.get(key)!;
    if (actual.decimals !== t.decimals) throw new Error('Indexer and token decimals disagree');
    return { ...t, ...actual };
  }
  async function simulate(calls: { target: Address; callData: Hex }[]) {
    const result = await client.call({ to: MULTICALL, blockNumber, data: encodeFunctionData({ abi: multiAbi, functionName: 'aggregate3', args: [calls.map(c => ({ ...c, allowFailure: false }))] }) });
    if (!result.data) throw new Error('Missing Morpho simulation');
    const decoded = decodeFunctionResult({ abi: multiAbi, functionName: 'aggregate3', data: result.data });
    if (decoded.length !== calls.length || decoded.some(c => !c.success)) throw new Error('Incomplete Morpho simulation');
    return decoded.map(c => c.returnData);
  }
  async function readMarket(ref: MorphoMarketRef): Promise<Position | null> {
    try {
      const params = await client.readContract({ address: morphoBlue, abi: coreAbi, functionName: 'idToMarketParams', args: [ref.id], blockNumber });
      const id = keccak256(encodeAbiParameters(parseAbiParameters('address,address,address,address,uint256'), [params.loanToken, params.collateralToken, params.oracle, params.irm, params.lltv]));
      if (!same(id, ref.id) || !same(params.loanToken, ref.loan.address) || (ref.collateral ? !same(params.collateralToken, ref.collateral.address) : !same(params.collateralToken, ZERO)) || params.lltv > WAD) throw new Error('Morpho market identity mismatch');
      const data = await simulate([
        { target: morphoBlue, callData: encodeFunctionData({ abi: coreAbi, functionName: 'accrueInterest', args: [params] }) },
        { target: morphoBlue, callData: encodeFunctionData({ abi: coreAbi, functionName: 'market', args: [ref.id] }) },
        { target: morphoBlue, callData: encodeFunctionData({ abi: coreAbi, functionName: 'position', args: [ref.id, wallet] }) },
      ]);
      const market = decodeFunctionResult({ abi: coreAbi, functionName: 'market', data: data[1] });
      const position = decodeFunctionResult({ abi: coreAbi, functionName: 'position', data: data[2] });
      if (!market.lastUpdate || position.supplyShares > market.totalSupplyShares || position.borrowShares > market.totalBorrowShares) throw new Error('Invalid Morpho state');
      if (position.supplyShares === 0n && position.borrowShares === 0n && position.collateral === 0n) return null;
      const supplyRaw = morphoSharesToAssets(position.supplyShares, market.totalSupplyAssets, market.totalSupplyShares);
      let borrowRaw = morphoSharesToAssets(position.borrowShares, market.totalBorrowAssets, market.totalBorrowShares, true);
      const broker = position.borrowShares > 0n && options?.readBorrow ? await options.readBorrow(ref.id, params) : null;
      if (broker) {
        if (broker.debt + 2n < borrowRaw) throw new Error('Broker debt is smaller than its core principal');
        borrowRaw = broker.debt;
      }
      const loan = await token(ref.loan);
      const collateral = position.collateral > 0n && ref.collateral ? await token(ref.collateral) : null;
      let oraclePrice: bigint | null = null;
      const collateralOracleChecks: NonNullable<Position['collateralOracleChecks']> = [];
      if (ref.collateral) {
        try { oraclePrice = options?.family === 'lista' ? await client.readContract({ address: morphoBlue, abi: coreAbi, functionName: 'getPrice', args: [params], blockNumber }) : await client.readContract({ address: params.oracle, abi: oracleAbi, functionName: 'price', blockNumber }); }
        catch { warnings.add('Some Morpho collateral oracles could not return a price. Affected positions are listed in Risk assessment.'); }
        collateralOracleChecks.push({ asset: ref.collateral.symbol, oracle: params.oracle, status: oraclePrice === null ? 'unavailable' : oraclePrice <= 0n ? 'zero' : 'ok' });
      }
      const health = morphoHealth(position.collateral, borrowRaw, oraclePrice, params.lltv);
      const currentRates = await interest.market(params, market);
      if (broker) currentRates.borrowRate = broker.borrowRate;
      const claim = units(supplyRaw, loan.decimals), found = supplyRaw > 0n && ref.collateral ? await cover({ id: ref.id, claim: supplyRaw, params, state: market, lenderPrice: oraclePrice, loan, collateral: ref.collateral }) : undefined;
      const { supplied, uncovered, covered, supplyRate } = counted(claim, loan.symbol, found, currentRates.supplyRate);
      const loanAsset: Asset = { ...currentRates, supplyRate, symbol: loan.symbol, address: loan.address, supplied, ...(uncovered ? { uncovered } : {}), borrowed: units(borrowRaw, loan.decimals), priceUsd: loan.priceUsd, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null };
      const assets = [loanAsset];
      let collateralAsset: Asset | undefined;
      if (collateral) {
        const quantity = units(position.collateral, collateral.decimals);
        if (same(collateral.address, loan.address)) {
          collateralAsset = loanAsset;
          loanAsset.supplyRate = weightedRate(loanAsset.supplyRate, loanAsset.supplied, rate(0, 'Morpho collateral itself earns no protocol lending interest.'), quantity);
          loanAsset.supplied += quantity;
          loanAsset.collateral = true;
          loanAsset.collateralSupplied = quantity;
          loanAsset.lltv = units(params.lltv, 18);
          loanAsset.lltvNote = 'Protocol LLTV applies only to pledged collateral; lending deposits of the same token are excluded from collateral capacity.';
          loanAsset.liquidationThreshold = loanAsset.supplied > 0 ? units(params.lltv, 18) * quantity / loanAsset.supplied : null;
        } else {
          collateralAsset = { supplyRate: rate(0, 'Morpho collateral is not lent out and earns no protocol interest. Intrinsic token yield is separate.'), symbol: collateral.symbol, address: collateral.address, supplied: quantity, borrowed: 0, priceUsd: collateral.priceUsd, collateral: true, liquidationThreshold: units(params.lltv, 18), liquidationPriceUsd: null };
          assets.push(collateralAsset);
        }
      }
      let liquidationQuote: Position['liquidationQuote'];
      if (borrowRaw > 0n && position.collateral > 0n && params.lltv > 0n && oraclePrice !== null && collateral) {
        const scaling = 10 ** (collateral.decimals - loan.decimals);
        const threshold = Number(borrowRaw) / Number(position.collateral) / units(params.lltv, 18) * scaling;
        liquidationQuote = { current: Number(oraclePrice) / 1e36 * scaling, threshold, unit: `${loan.symbol} per ${collateral.symbol}` };
        if (oraclePrice > 0n && collateralAsset && loan.priceUsd !== null && !same(collateral.address, loan.address)) collateralAsset.liquidationPriceUsd = threshold * loan.priceUsd;
      }
      const suppliedUsd = covered?.part === null ? null : total(assets, 'supplied'); const debtUsd = total(assets, 'borrowed');
      const supplyOnly = position.supplyShares > 0n && position.borrowShares === 0n && position.collateral === 0n;
      const marketCollateral = collateral ?? ref.collateral;
      const morphoMarket = { loanAsset: { address: loan.address, symbol: loan.symbol }, collateralAsset: marketCollateral ? { address: marketCollateral.address, symbol: marketCollateral.symbol } : null, supplyOnly };
      if (total(assets, 'supplied') === null || debtUsd === null) warnings.add('Some Morpho USD prices are unavailable. Token balances and oracle-based risk remain visible; dollar totals are incomplete.');
      if (borrowRaw > 0n && oraclePrice === 0n) warnings.add('A Morpho liquidation oracle reports zero: the protocol values that collateral at zero for borrowing risk.');
      return { ...(covered ? { covered } : {}), collateralOracleChecks, morphoMarket, id: `morpho-market-${ref.id}`, label: supplyOnly ? `Morpho lending deposit · ${loan.symbol} · ${marketCollateral?.symbol ?? 'unsecured'} / ${loan.symbol} · ${ref.id.slice(0, 10)}…` : `Morpho · ${marketCollateral?.symbol ?? 'no collateral'} / ${loan.symbol} · ${ref.id.slice(0, 10)}…`, suppliedUsd, debtUsd, healthFactor: health, risk: riskLevel(borrowRaw > 0n ? 1 : 0, health), assets: assets.filter(a => a.supplied > 0 || a.borrowed > 0 || a.uncovered), liquidationQuote, notes: [
        ...(supplyOnly ? [`This is your direct ${loan.symbol} lending deposit in one Morpho market, displayed in deposit format. You have no pledged collateral or borrowing in this market. ${marketCollateral ? `${marketCollateral.symbol} is the market's accepted collateral, not an asset you supplied.` : 'This market has no collateral token.'} It is not a curated ERC-4626 vault.`] : []),
        'Each Morpho market has separate collateral and debt. Loan-token lending deposits do not protect a borrowing position, even in this same market.',
        `Interest is simulated to the displayed ${deployment.name} block without sending a transaction. Supply rounds down and debt rounds up using Morpho’s virtual assets and shares.`,
        'Health uses the market’s own liquidation oracle and loan-to-value limit. Dollar liquidation estimates assume the debt token price and both balances stay fixed; protocol rounding may shift the exact boundary.',
        discovery.valuationSource ?? 'USD prices are indicative prices from Morpho’s lookup service and may update at a different time from the Ethereum balances. Oracle prices determine risk, not the indicative dollar prices.',
      ] };
    } catch {
      warnings.add('Some Morpho markets could not be read or verified. Their balances and risk are unknown.');
      return unknown(`morpho-market-${ref.id}`, `Morpho market · ${ref.id.slice(0, 10)}…`);
    }
  }
  /** Only the part of a vault that its markets can pay back is counted, and none of the interest of the others (rules 52, 88 and 89). */
  async function countedVault(address: Address, claim: number, symbol: string, paper: InterestRate): Promise<Counted> {
    const inside = interest.vaultContents(address), sums = new Map<Hex, bigint>();
    for (const p of inside?.parts ?? []) sums.set(p.id, (sums.get(p.id) ?? 0n) + p.amount);
    if (!inside || !inside.total || paper.apr === null) return { supplied: claim, supplyRate: paper };
    const found = vaultCover(inside, await Promise.all([...sums].map(async ([id, amount]) => { const quote = await interest.marketQuote(id); return { amount: Number(amount), apr: quote.apr, part: isFull(quote.state) ? await cover({ id, claim: amount, params: quote.params, state: quote.state }) : undefined }; })));
    if (!found) return { supplied: claim, supplyRate: paper };
    const { part, apr, failed, unknown } = found, supplyRate = { ...paper, apr, note: `${paper.note} The interest of markets whose borrowers can't pay it back is left out.` };
    return part === 1 ? { supplied: claim, supplyRate } : { supplied: claim * part, uncovered: claim * (1 - part), supplyRate, covered: { part, claim, symbol, paperApr: paper.apr, vault: { failed, unknown } } };
  }
  async function readVault(ref: MorphoVaultRef): Promise<Position | null> {
    try {
      const legacy = options?.family === 'lista' && options.legacyVaults?.some(v => same(v.address, ref.address) && same(v.asset, ref.asset.address));
      const registered = legacy || await client.readContract({ address: ref.factory, abi: factoryAbi, functionName: options?.family === 'lista' ? 'isMoolahVault' : ref.version === 1 ? 'isMetaMorpho' : 'isVaultV2', args: [ref.address], blockNumber });
      if (!registered) throw new Error('Vault not recognized by its factory');
      const underlying = await client.readContract({ address: ref.address, abi: vaultAbi, functionName: 'asset', blockNumber });
      if (!same(underlying, ref.asset.address)) throw new Error('Vault underlying mismatch');
      const roles: NonNullable<Position['vault']>['roles'] = [];
      for (const role of ref.roles ?? []) {
        if (role === 'creator') { roles.push({ role, source: 'api' }); continue; }
        try {
          const current = await client.readContract({ address: ref.address, abi: vaultAbi, functionName: role, blockNumber });
          if (same(current, wallet)) roles.push({ role, source: 'onchain' });
          else warnings.add('Some Morpho vault roles changed since indexing. Only roles confirmed at the displayed block are retained.');
        } catch { roles.push({ role, source: 'api' }); warnings.add('Some Morpho vault roles could not be checked on-chain. Indexed roles are labeled separately.'); }
      }
      let raw: bigint; let vaultTotalRaw: bigint | null = null;
      if (ref.version === 1) {
        const core = await client.readContract({ address: ref.address, abi: vaultAbi, functionName: options?.family === 'lista' ? 'MOOLAH' : 'MORPHO', blockNumber });
        if (!same(core, morphoBlue)) throw new Error('Wrong Morpho deployment');
        const shares = await client.readContract({ address: ref.address, abi: vaultAbi, functionName: 'balanceOf', args: [wallet], blockNumber });
        if (shares === 0n && !roles.length) return null;
        raw = shares === 0n ? 0n : await client.readContract({ address: ref.address, abi: vaultAbi, functionName: 'convertToAssets', args: [shares], blockNumber });
        try { vaultTotalRaw = await client.readContract({ address: ref.address, abi: vaultAbi, functionName: 'totalAssets', blockNumber }); } catch { /* Vault-wide context is independent of the wallet's balance. */ }
      } else {
        // Read post-accrual shares, fees, and totals together. No dependent calls escape this eth_call.
        const calls = [
          encodeFunctionData({ abi: vaultAbi, functionName: 'accrueInterest' }),
          encodeFunctionData({ abi: vaultAbi, functionName: 'balanceOf', args: [wallet] }),
          encodeFunctionData({ abi: vaultAbi, functionName: 'totalSupply' }),
          encodeFunctionData({ abi: vaultAbi, functionName: '_totalAssets' }),
          encodeFunctionData({ abi: vaultAbi, functionName: 'virtualShares' }),
        ];
        const data = await simulate(calls.map(callData => ({ target: ref.address, callData })));
        const shares = decodeFunctionResult({ abi: vaultAbi, functionName: 'balanceOf', data: data[1] });
        if (shares === 0n && !roles.length) return null;
        const supply = decodeFunctionResult({ abi: vaultAbi, functionName: 'totalSupply', data: data[2] });
        const assets = decodeFunctionResult({ abi: vaultAbi, functionName: '_totalAssets', data: data[3] });
        const virtual = decodeFunctionResult({ abi: vaultAbi, functionName: 'virtualShares', data: data[4] });
        if ((shares > 0n && supply + virtual === 0n) || shares > supply) throw new Error('Invalid vault accounting');
        vaultTotalRaw = assets;
        raw = shares === 0n ? 0n : shares * (assets + 1n) / (supply + virtual);
      }
      const vaultRate = await interest.vault(ref.address, ref.version, ref.asset.address);
      const underlyingToken = await token(ref.asset);
      const { supplied, covered, uncovered, supplyRate } = raw > 0n ? await countedVault(ref.address, units(raw, underlyingToken.decimals), underlyingToken.symbol, vaultRate) : { supplied: 0, supplyRate: vaultRate, covered: undefined, uncovered: undefined };
      const suppliedUsd = covered?.part === null ? null : supplied === 0 ? 0 : underlyingToken.priceUsd === null ? null : supplied * underlyingToken.priceUsd;
      const totalAssets = vaultTotalRaw === null ? null : units(vaultTotalRaw, underlyingToken.decimals);
      const vaultAssetsUsd = totalAssets === 0 ? 0 : totalAssets === null || underlyingToken.priceUsd === null ? null : totalAssets * underlyingToken.priceUsd;
      const vault = { address: ref.address, version: ref.version, roles, totalAssets, totalAssetsUsd: vaultAssetsUsd !== null && Number.isFinite(vaultAssetsUsd) ? vaultAssetsUsd : null };
      if (supplied > 0 && underlyingToken.priceUsd === null) warnings.add('Some Morpho vaults have unavailable USD prices. Their underlying token quantities are still shown.');
      return { ...(covered ? { covered } : {}), vault, id: `morpho-vault-${ref.address}`, label: `Morpho vault V${ref.version} · ${ref.name}`, suppliedUsd, debtUsd: 0, healthFactor: null, risk: 'no-debt', assets: [{ supplyRate, address: underlyingToken.address, symbol: underlyingToken.symbol, supplied, ...(uncovered ? { uncovered } : {}), borrowed: 0, priceUsd: underlyingToken.priceUsd, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null }], notes: ['Vault shares are converted once to current underlying assets. The vault’s own loans are not added again as wallet deposits.', ref.version === 2 ? 'Vault V2 interest and fee-share minting are simulated in one read-only call before valuing this position.' : 'Vault V1 underlying value comes from its current ERC-4626 share conversion.', 'This is a deposit-only holding: there is no wallet borrowing balance or collateral liquidation price.', 'Vault-wide assets belong to all depositors and are never included as the wallet’s own balance. Creator roles use Morpho API creation records; owner/curator roles are rechecked on chain where available.'] };
    } catch {
      warnings.add('Some Morpho vault holdings could not be read or verified. Their balances are unknown.');
      return { ...unknown(`morpho-vault-${ref.address}`, `Morpho vault · ${ref.name}`), vault: { address: ref.address, version: ref.version, roles: [], totalAssets: null, totalAssetsUsd: null } };
    }
  }
  const uniqueMarkets = [...new Map(discovery.markets.map(m => [m.id.toLowerCase(), m])).values()];
  const uniqueVaults = [...new Map(discovery.vaults.map(v => [v.address.toLowerCase(), v])).values()];
  if (uniqueMarkets.length !== discovery.markets.length || uniqueVaults.length !== discovery.vaults.length) warnings.add('Duplicate Morpho entries were counted once; complete lookup coverage could not be confirmed.');
  const [markets, vaults] = await Promise.all([mapLimited(uniqueMarkets, readMarket), mapLimited(uniqueVaults, readVault)]);
  return { balanceDiscoveryComplete: discovery.holdingsComplete, id: 'morpho', name: 'Morpho', status: warnings.size ? 'partial' : 'ok', coverage: discovery.coverage ?? MORPHO_COVERAGE.replace('Ethereum', deployment.name), message: warnings.size ? [...warnings].join(' ') : undefined, positions: [...markets, ...vaults].filter((p): p is Position => p !== null) };
}
