import { formatUnits, type Address } from 'viem';
import { eulerRegistry, createEulerReader, eulerAddress, resolveEulerCap } from './euler.js';
import { eulerVaultAbi } from './abis/euler.js';
import { eulerLoanRates, type EulerVault } from './loan-rate-models.js';
import { marketTerms } from './deposit-rate.js';
import { rateFacts, type FoundMarket } from './rate-facts.js';
import { liquidityQuote } from './market-liquidity.js';
import { roomLeft, withRoom, type Room } from './supply-room.js';
import { largestVaults, matchesSupply, matchesBorrow, marketPair, limited, option, type Reader } from './market-readers.js';
export const createEulerMarketReader = (runLimited = limited, maximumVaults = 4096, prefilterCollateral = false): Reader => async (client, network, block, targets, warn) => {
  const registry = await eulerRegistry(client, network, block, warn, maximumVaults), reader = createEulerReader(client, network, block);
  const wanted = new Set(targets.flatMap(t => t.borrowed ? t.borrows : t.supplies));
  const assetsByVault = new Map<string, string>();
  const chunks = Array.from({ length: Math.ceil(registry.vaults.length / 100) }, (_, i) => registry.vaults.slice(i * 100, (i + 1) * 100));
  const relevant = (await runLimited(chunks, async addresses => {
    const rows = await client.multicall({ contracts: addresses.map(address => ({ address, abi: eulerVaultAbi, functionName: 'asset' as const })), blockNumber: block, allowFailure: true, batchSize: 8192 });
    if (rows.length !== addresses.length) throw new Error('Incomplete metadata batch');
    return rows.flatMap((row, index) => {
      if (row.status !== 'success' || typeof row.result !== 'string') { warn('Some Euler vault assets could not be discovered.'); return []; }
      assetsByVault.set(addresses[index].toLowerCase(), row.result.toLowerCase());
      return targets.some(t=>t.borrowed?t.anyBorrow:t.anySupply) || wanted.has(row.result.toLowerCase()) ? [addresses[index]] : [];
    });
  }, warn)).flat();
  let selected = relevant;
  if (prefilterCollateral && targets.every(t => t.borrowed && !t.anySupply)) {
    // Batch inventory can filter unrelated debt vaults before expensive rate/oracle reads.
    const accepted = new Set<string>();
    await runLimited(Array.from({length: Math.ceil(relevant.length / 100)}, (_, i) => relevant.slice(i * 100, (i + 1) * 100)), async addresses => {
      const rows = await client.multicall({contracts: addresses.map(address => ({address, abi:eulerVaultAbi, functionName:'LTVList' as const})), blockNumber:block, allowFailure:true, batchSize:8192});
      if(rows.length !== addresses.length) throw Error('Incomplete collateral catalog');
      rows.forEach((row,i) => {
        if(row.status !== 'success'){ warn('Some Euler collateral catalogs could not be read.'); accepted.add(addresses[i].toLowerCase()); return; }
        if(row.result.some(v => { const asset=assetsByVault.get(v.toLowerCase()); return asset && targets.some(t=>matchesSupply(t,asset)); })) accepted.add(addresses[i].toLowerCase());
      });
    }, warn);
    selected = relevant.filter(a=>accepted.has(a.toLowerCase()));
  }
  let sizes = new Map<string, bigint>();
  if (targets.every(t => t.largestOnly)) {
    sizes = await largestVaults(client, block, relevant);
    selected = relevant.filter(a => sizes.has(a));
  }
  const lending = new Map<string, EulerVault>();
  const roomOf = async (vault: Address, decimals: number): Promise<Room> => {
    try {
      const [caps, { cash, borrowed }] = await Promise.all([client.readContract({ address: vault, abi: eulerVaultAbi, functionName: 'caps', blockNumber: block }), reader.interest(vault)]), cap = resolveEulerCap(caps[0]);
      return cap === null ? undefined : cash === null || borrowed === null ? null : roomLeft(cap, cash + borrowed, decimals);
    } catch { return null; }
  };
  // Reads that start together share one request.
  const options = (await runLimited(selected, async address => {
    const info = await reader.vault(address), rates = await reader.interest(address);
    const hooks = await client.readContract({ address, abi: eulerVaultAbi, functionName: 'hookConfig', blockNumber: block });
    const results: FoundMarket[] = [];
    for (const target of targets) {
      if (!target.borrowed) {
        if (!matchesSupply(target, info.asset.toLowerCase()) || (hooks[1] & 1) !== 0) continue;
        if (rates.supplyRate.apr === null) { warn('Some Euler supply APRs are unavailable.'); continue; }
        const caps = await client.readContract({ address, abi: eulerVaultAbi, functionName: 'caps', blockNumber: block });
        const cap = resolveEulerCap(caps[0]);
        if (cap !== null && rates.cash !== null && rates.borrowed !== null && cap <= rates.cash + rates.borrowed) continue;
        const candidate: FoundMarket = option(marketPair(target,info.asset), 'Euler', network, block, address, info.name, rates.supplyRate.apr, null, null, 'Euler V2 EVK direct vault deposit. APR is current interest after the vault fee; custom deposit hooks and exhausted caps are excluded.');
        candidate.url = `https://app.euler.finance/vault/${address}?network=${network}`; if (sizes.has(address)) candidate.vaultAssets = String(sizes.get(address)); if (rates.cash !== null && rates.borrowed !== null) {
          // Anyone can open a vault. Which loans stand on which of its accepted coins is not known, so their sale is not tested.
          const amount = (raw: bigint) => Number(formatUnits(raw, info.decimals));
          candidate.lending = { lent: amount(rates.cash + rates.borrowed), free: amount(rates.cash), uncovered: 0, broken: 0, backing: [] };
          candidate.note += ' DeFiMon does not test the sale of the coins behind the loans of an Euler vault.';
        }
        if (!target.discovery && cap !== null) candidate.supplyRoom = rates.cash === null || rates.borrowed === null ? null : roomLeft(cap, rates.cash + rates.borrowed, info.decimals);
        if (rates.cash !== null) candidate.liquidity = liquidityQuote(rates.cash, info.decimals, info.symbol, info.asset, 'Cash in the vault that lenders can take back now.');
        Object.assign(candidate, rateFacts(target, { kind: 'shares', vault: address }));
        if (candidate.terms !== undefined && rates.cash !== null && rates.borrowed !== null && rates.borrowRate.apr !== null) lending.set(address, { address, decimals: info.decimals, cash: rates.cash, borrowed: rates.borrowed, rateNow: rates.borrowRate.apr });
        results.push(candidate); continue;
      }
      if (!matchesBorrow(target, info.asset.toLowerCase()) || (hooks[1] & (1 << 6)) !== 0) continue;
      if (rates.borrowRate.apr === null) { warn('Some Euler borrow APRs are unavailable.'); continue; }
      const collateral = await client.readContract({ address, abi: eulerVaultAbi, functionName: 'LTVList', blockNumber: block });
      const liquidity = await reader.liquidity(address);
      const rows = await runLimited([...collateral], async raw => {
        const collateralAddress = eulerAddress(raw);
        const underlying = assetsByVault.get(collateralAddress.toLowerCase());
        if (underlying && !matchesSupply(target, underlying)) return [];
        const collateralInfo = await reader.vault(collateralAddress);
        if (!matchesSupply(target, collateralInfo.asset.toLowerCase())) return [];
        const [borrowLtv, liquidationLtv, collateralRate, collateralHooks, room] = await Promise.all([
          client.readContract({ address, abi: eulerVaultAbi, functionName: 'LTVBorrow', args: [collateralAddress], blockNumber: block }),
          client.readContract({ address, abi: eulerVaultAbi, functionName: 'LTVLiquidation', args: [collateralAddress], blockNumber: block }),
          reader.interest(collateralAddress),
          client.readContract({ address: collateralAddress, abi: eulerVaultAbi, functionName: 'hookConfig', blockNumber: block }),
          target.discovery ? undefined : roomOf(collateralAddress, collateralInfo.decimals),
        ]);
        if (borrowLtv === 0 || liquidationLtv > 10000 || (collateralHooks[1] & 1) !== 0) return [];
        if (collateralRate.supplyRate.apr === null) { warn('Some Euler collateral lending APRs are unavailable.'); return []; }
        return [{ ...option(marketPair(target,collateralInfo.asset,info.asset), 'Euler', network, block, address, info.name, collateralRate.supplyRate.apr, rates.borrowRate.apr!, liquidationLtv / 10000, 'Euler V2 isolated debt vault with the listed receipt vault accepted as collateral. Current liquidation LTV may ramp over time. Borrow APR excludes compounding; Borrow APY uses Euler’s compounding formula at the same block. External incentives and custom borrow/deposit hooks are excluded.'), borrowApy: rates.borrowApy, route: collateralAddress.toLowerCase(), collateralVault: { address: collateralAddress, label: collateralInfo.name, url: `https://app.euler.finance/vault/${collateralAddress}?network=${network}` }, liquidity, url: `https://app.euler.finance/vault/${address}?network=${network}`, ...(target.discovery ? {} : { collateralLtv: borrowLtv / 10000, ...withRoom(room) }), ...rateFacts(target, { kind: 'euler', vault: address }) }];
      }, warn);
      const found = rows.flat();
      if (found.length && rates.cash !== null && rates.borrowed !== null) lending.set(address, { address, decimals: info.decimals, cash: rates.cash, borrowed: rates.borrowed, rateNow: rates.borrowRate.apr });
      results.push(...found);
    }
    return results;
  }, warn, 16)).flat();
  // Read together at the end: in between, these reads would split the shared requests of the other vaults.
  const models = await eulerLoanRates(client, network, [...lending.values()], block), loanRates = new Map([...lending.keys()].map((address, i) => [address, models[i]]));
  return options.map(row => { const model = loanRates.get(row.market) ?? null; return row.borrowApr !== null ? { ...row, loanRate: model } : row.terms === undefined ? row : { ...row, terms: marketTerms(model) }; });
};

export const readEulerMarkets = createEulerMarketReader();
