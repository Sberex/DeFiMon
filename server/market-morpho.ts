import { formatUnits, parseAbi, parseUnits, type Address } from 'viem';
import { morphoApi } from './morpho-api.js';
import { morphoVaultDirectory, type MorphoVaultRow } from './morpho-vault-list.js';
import { createMorphoRates, shareSimulations } from './morpho-rates.js';
import { morphoCoreAbi, morphoFactoryAbi } from './abis/morpho.js';
import type { ChainClient } from './rpc.js';
import type { NetworkId } from '../src/types.js';
import { lendingLimits } from '../src/app-config.js';
import { marketTerms, vaultTerms } from './deposit-rate.js';
import { morphoLoanRate } from './loan-rate-models.js';
import { rateFacts } from './rate-facts.js';
import { liquidityQuote, tokenMetadata } from './market-liquidity.js';
import { networks } from './networks.js';
import { walletPrices } from './wallet-prices.js';
import { marketFacts, partsOf, vaultFacts } from './lending-check.js';
import type { RateCounter } from './month-rates.js';
import { useOf } from '../src/loan-rate.js';
import type { LendingFacts } from '../src/lending-quality.js';
import { largestVaults, matchesSupply, matchesBorrow, marketPair, limited, option, type Reader } from './market-readers.js';
const MAX_RECORDS = 500;
/** Reads that start together share one request, so more places at once means fewer requests to the provider. */
const AT_ONCE = 24;
const vaultSizeAbi = parseAbi(['function totalAssets() view returns (uint256)']);
type Sized<T> = { item: T; token?: string; raw?: bigint };
/** Largest first, without places that are too small to mention. Hundreds of tiny markets would otherwise use up the time of the search.
 * A place whose size or price did not answer stays in the search, after the others. */
export async function worthReading<T>(client: ChainClient, network: NetworkId, block: bigint, places: Sized<T>[], readPrices = walletPrices): Promise<T[]> {
  const tokens = [...new Set(places.flatMap(p => p.token ? [p.token.toLowerCase()] : []))];
  const coins = await Promise.all(tokens.map(async token => ({ address: token as Address, decimals: (await tokenMetadata(client, token as Address, block)).decimals })));
  const prices = coins.length ? await readPrices(client, network, block, coins) : new Map<string, number>();
  const usd = ({ token, raw }: Sized<T>) => { const coin = coins.find(c => c.address === token?.toLowerCase()), price = coin && prices.get(coin.address); return raw === undefined || !coin || !price ? null : Number(formatUnits(raw, coin.decimals)) * price; };
  return places.map(place => ({ place, usd: usd(place) })).filter(p => p.usd === null || p.usd >= lendingLimits.ignoreBelowUsd).sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0)).map(p => p.place.item);
}
/** All markets in a few requests. */
async function largeMarkets(client: ChainClient, network: NetworkId, block: bigint, ids: `0x${string}`[]) {
  const core = networks[network].morphoBlue!;
  const [params, states] = await Promise.all((['idToMarketParams', 'market'] as const).map(functionName => client.multicall({ contracts: ids.map(id => ({ address: core, abi: morphoCoreAbi, functionName, args: [id] as const })), blockNumber: block, allowFailure: true, batchSize: 8192 })));
  return worthReading(client, network, block, ids.map((item, i) => ({ item, token: (params[i].result as { loanToken: string } | undefined)?.loanToken, raw: (states[i].result as { totalSupplyAssets: bigint } | undefined)?.totalSupplyAssets })));
}
async function largeVaults(client: ChainClient, network: NetworkId, block: bigint, vaults: MorphoVaultRow[]) {
  const totals = await client.multicall({ contracts: vaults.map(v => ({ address: v.address, abi: vaultSizeAbi, functionName: 'totalAssets' as const })), blockNumber: block, allowFailure: true, batchSize: 8192 });
  return worthReading(client, network, block, vaults.map((item, i) => ({ item, token: item.asset, raw: totals[i].result as bigint | undefined })));
}
const freeToTake = (raw: bigint, { decimals, symbol }: { decimals: number; symbol: string }, token: string) => liquidityQuote(raw, decimals, symbol, token, 'Coins that lenders can take out now. A vault can be out of its markets only as far as these have free coins.');
export const readMorphoMarkets: Reader = async (client, network, block, targets, warn) => {
  const api = morphoApi(fetch), chainId = networks[network].id;
  const rates = createMorphoRates(shareSimulations(client), block, networks[network].morphoBlue!);
  const facts = new Map<string, Promise<LendingFacts>>();
  let listed: Promise<Set<string>> | undefined;
  const isListed = async (id: string) => (await (listed ??= api.listedMarkets(chainId).catch(() => { warn('Morpho’s own list of markets was unavailable, so places whose collateral only its issuer buys back can be missing.'); return new Set<string>(); }))).has(id.toLowerCase());
  /** What stands behind the loans of one market. Read once, however many vaults lend there. */
  const factsOf = (id: `0x${string}`) => { let found = facts.get(id); if (!found) facts.set(id, found = Promise.all([rates.marketQuote(id), isListed(id)]).then(([entry, known]) => marketFacts(client, networks[network].morphoBlue!, block, entry, undefined, known))); return found; };
  const limitReached = `Morpho search reached its ${MAX_RECORDS}-record limit. More alternatives may exist.`;
  const results = await limited(targets, async target => {
    const filter = target.borrowed ? { loans: target.anyBorrow ? undefined : target.borrows, collaterals: target.anySupply ? undefined : target.supplies } : { loans: target.supplies };
    let records: `0x${string}`[] = [];
    if (!target.largestOnly) try {
      const search = await api.searchMarkets(chainId, filter, MAX_RECORDS);
      if (!search.complete) warn(limitReached);
      records = search.ids;
    } catch { warn('Morpho direct-market discovery was unavailable.'); }
    // Without the sizes every market is read, as before.
    if (!target.borrowed && records.length) records = await largeMarkets(client, network, block, records).catch(() => records);
    const markets = await limited(records, async id => {
      const entry = await rates.marketQuote(id);
      if (target.discovery && !/^0x0{40}$/i.test(entry.params.collateralToken)) {
        const price = await client.readContract({address:entry.params.oracle,abi:parseAbi(['function price() view returns(uint256)']),functionName:'price',blockNumber:block});
        if(price<=0n){warn('A Morpho collateral oracle returned no valid price; that market is omitted.');return [];}
      }
      if (target.borrowed) {
        if (!matchesSupply(target, entry.params.collateralToken.toLowerCase()) || !matchesBorrow(target, entry.params.loanToken.toLowerCase()) || entry.params.lltv === 0n || (target.discovery ? entry.state.totalSupplyAssets < entry.state.totalBorrowAssets : entry.state.totalSupplyAssets <= entry.state.totalBorrowAssets) || entry.borrowApr === null) return [];
        let liquidity = null, loanRate = null;
        try { const metadata = await tokenMetadata(client, entry.params.loanToken, block); liquidity = liquidityQuote(entry.state.totalSupplyAssets - entry.state.totalBorrowAssets, metadata.decimals, metadata.symbol, entry.params.loanToken, 'Morpho total available market liquidity: accrued supplied loan assets minus accrued borrowed loan assets. Collateral TVL is not included.'); loanRate = morphoLoanRate(network, networks[network].morphoBlue!, id, entry.params.irm, entry.state, metadata.decimals, entry.borrowApr); } catch { /* Keep verified rates when liquidity metadata is unavailable. */ }
        return [{ ...option(marketPair(target,entry.params.collateralToken,entry.params.loanToken), 'Morpho', network, block, id, `Blue market ${id.slice(0, 10)}…`, 0, entry.borrowApr, Number(entry.params.lltv) / 1e18, 'Isolated collateral earns no protocol lending interest. Instant IRM rate after simulated accrual; excludes reward-token incentives.'), liquidity, loanRate, ...rateFacts(target, { kind: 'morpho', core: networks[network].morphoBlue!, id }) }];
      }
      if (!matchesSupply(target, entry.params.loanToken.toLowerCase())) return [];
      return [option(marketPair(target,entry.params.loanToken), 'Morpho', network, block, id, `Blue lending market ${id.slice(0, 10)}…`, entry.apr, null, null, 'Direct lending into one isolated market, not a diversified vault. Rate excludes reward-token incentives.')];
    }, warn, AT_ONCE);
    let vaults: MorphoVaultRow[] = [], sizes = new Map<string, bigint>();
    if (!target.borrowed) try {
      const directory = await (target.largestOnly ? morphoVaultDirectory(fetch, network, async () => []) : morphoVaultDirectory(fetch, network));
      directory.warnings.forEach(warn);
      for (const version of [1, 2] as const) {
        const matching = directory.vaults.filter(v => v.version === version && matchesSupply(target, v.asset.toLowerCase()));
        if (matching.length > MAX_RECORDS) warn(limitReached);
        vaults.push(...matching.slice(0, MAX_RECORDS));
      }
      if (target.largestOnly) {
        sizes = await largestVaults(client, block, vaults.map(v => v.address));
        vaults = vaults.filter(v => sizes.has(v.address));
      } else if (vaults.length) vaults = await largeVaults(client, network, block, vaults).catch(() => vaults);
    } catch { warn('Morpho vault search was unavailable. Other verified markets remain visible.'); }
    const vaultOptions = await limited(vaults, async ({ address, version, asset, factory, name }) => {
        const registered = await client.readContract({ address: factory, abi: morphoFactoryAbi, functionName: version === 1 ? 'isMetaMorpho' : 'isVaultV2', args: [address], blockNumber: block });
        if (!registered) throw new Error('Unregistered vault');
        const rate = await rates.vault(address, version, asset);
        if (rate.apr === null) { warn('Some Morpho vault allocation rates are unavailable.'); return []; }
        const candidate = option(marketPair(target,asset), 'Morpho', network, block, address, `Vault V${version} · ${name.slice(0, 160)}`, rate.apr, null, null, 'Current allocation-weighted APR after vault fees. Deposit caps and access restrictions must be checked.');
        candidate.url = `https://app.morpho.org/${network}/vault/${address}`;
        if (sizes.has(address)) candidate.vaultAssets = String(sizes.get(address));
        return [candidate];
    }, warn, AT_ONCE);
    // Read for all places together at the end: one after the other these reads would take the time of the search.
    const places = await Promise.all([...markets.flat(), ...vaultOptions.flat()].map(async row => {
      if (row.borrowApr !== null) return [row];
      try {
        const vault = vaults.find(v => v.address === row.market), asset = vault ? vault.asset : (await rates.marketQuote(row.market as `0x${string}`)).params.loanToken, metadata = await tokenMetadata(client, asset, block);
        const contents = vault && rates.vaultContents(vault.address);
        if (vault && !contents) throw new Error('Vault contents were not read');
        const lending = contents ? await vaultFacts(contents.total, contents.parts, metadata.decimals, async id => ({ apr: (await rates.marketQuote(id)).apr, facts: await factsOf(id) })) : await factsOf(row.market as `0x${string}`);
        const model = async (id: `0x${string}`) => { const { params, state, borrowApr } = await rates.marketQuote(id); return { borrowersPay: (borrowApr ?? 0) * useOf(Number(state.totalBorrowAssets), Number(state.totalSupplyAssets)), model: borrowApr === null ? null : morphoLoanRate(network, networks[network].morphoBlue!, id, params.irm, state, metadata.decimals, borrowApr) }; };
        const terms = target.deposit === undefined ? null : contents ? vaultTerms(await Promise.all(partsOf(contents).map(async ({ id, part }) => ({ part, ...await model(id) })))) : marketTerms((await model(row.market as `0x${string}`)).model);
        const counter: RateCounter = vault ? { kind: 'shares', vault: vault.address } : { kind: 'morpho-lent', core: networks[network].morphoBlue!, id: row.market as `0x${string}` };
        return [{ ...row, ...rateFacts(target, counter, terms), lending, liquidity: freeToTake(parseUnits(lending.free.toFixed(Math.min(metadata.decimals, 18)), metadata.decimals), metadata, asset) }];
      } catch { warn('What stands behind the loans of some Morpho markets could not be read; lending there is not suggested.'); return []; }
    }));
    return places.flat();
  }, warn);
  return results.flat();
};
