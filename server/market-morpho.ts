import { parseAbi, parseUnits } from 'viem';
import { morphoApi } from './morpho-api.js';
import { morphoVaultDirectory, type MorphoVaultRow } from './morpho-vault-list.js';
import { createMorphoRates } from './morpho-rates.js';
import { morphoFactoryAbi } from './abis/morpho.js';
import { morphoLoanRate } from './loan-rate-models.js';
import { liquidityQuote, tokenMetadata } from './market-liquidity.js';
import { networks } from './networks.js';
import { marketFacts, vaultFacts } from './lending-check.js';
import type { LendingFacts } from '../src/lending-quality.js';
import { largestVaults, matchesSupply, matchesBorrow, marketPair, limited, option, type Reader } from './market-readers.js';
const MAX_RECORDS = 500;
const freeToTake = (raw: bigint, { decimals, symbol }: { decimals: number; symbol: string }, token: string) => liquidityQuote(raw, decimals, symbol, token, 'Coins that lenders can take out now. A vault can be out of its markets only as far as these have free coins.');
export const readMorphoMarkets: Reader = async (client, network, block, targets, warn) => {
  const api = morphoApi(fetch), chainId = networks[network].id;
  const rates = createMorphoRates(client, block, networks[network].morphoBlue!);
  const facts = new Map<string, Promise<LendingFacts>>();
  /** What stands behind the loans of one market. Read once, however many vaults lend there. */
  const factsOf = (id: `0x${string}`) => { let found = facts.get(id); if (!found) facts.set(id, found = rates.marketQuote(id).then(entry => marketFacts(client, networks[network].morphoBlue!, block, entry))); return found; };
  const limitReached = `Morpho search reached its ${MAX_RECORDS}-record limit. More alternatives may exist.`;
  const results = await limited(targets, async target => {
    const filter = target.borrowed ? { loans: target.anyBorrow ? undefined : target.borrows, collaterals: target.anySupply ? undefined : target.supplies } : { loans: target.supplies };
    let records: `0x${string}`[] = [];
    if (!target.largestOnly) try {
      const search = await api.searchMarkets(chainId, filter, MAX_RECORDS);
      if (!search.complete) warn(limitReached);
      records = search.ids;
    } catch { warn('Morpho direct-market discovery was unavailable.'); }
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
        return [{ ...option(marketPair(target,entry.params.collateralToken,entry.params.loanToken), 'Morpho', network, block, id, `Blue market ${id.slice(0, 10)}…`, 0, entry.borrowApr, Number(entry.params.lltv) / 1e18, 'Isolated collateral earns no protocol lending interest. Instant IRM rate after simulated accrual; excludes reward-token incentives.'), liquidity, loanRate }];
      }
      if (!matchesSupply(target, entry.params.loanToken.toLowerCase())) return [];
      return [option(marketPair(target,entry.params.loanToken), 'Morpho', network, block, id, `Blue lending market ${id.slice(0, 10)}…`, entry.apr, null, null, 'Direct lending into one isolated market, not a diversified vault. Rate excludes reward-token incentives.')];
    }, warn);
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
      }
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
    }, warn);
    // Read for all places together at the end: one after the other these reads would take the time of the search.
    const places = await Promise.all([...markets.flat(), ...vaultOptions.flat()].map(async row => {
      if (row.borrowApr !== null) return [row];
      try {
        const vault = vaults.find(v => v.address === row.market), asset = vault ? vault.asset : (await rates.marketQuote(row.market as `0x${string}`)).params.loanToken, metadata = await tokenMetadata(client, asset, block);
        const contents = vault && rates.vaultContents(vault.address);
        if (vault && !contents) throw new Error('Vault contents were not read');
        const lending = contents ? await vaultFacts(contents.total, contents.parts, metadata.decimals, async id => ({ apr: (await rates.marketQuote(id)).apr, facts: await factsOf(id) })) : await factsOf(row.market as `0x${string}`);
        return [{ ...row, lending, liquidity: freeToTake(parseUnits(lending.free.toFixed(Math.min(metadata.decimals, 18)), metadata.decimals), metadata, asset) }];
      } catch { warn('What stands behind the loans of some Morpho markets could not be read; lending there is not suggested.'); return []; }
    }));
    return places.flat();
  }, warn);
  return results.flat();
};
