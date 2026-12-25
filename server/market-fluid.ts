import { sameTwoAssetBasket } from '../src/recommendation-filters.js';
import { parseAbi, type Address } from 'viem';
import { fluidMarketLiquidity, fluidPairRoom } from './fluid-market-liquidity.js';
import { withRoom, type Room } from './supply-room.js';
import { fluidMarketAbi } from './abis/fluid-markets.js';
import { lendingResolverAbi } from './abis/fluid.js';
import { createFluidLoanRates } from './loan-rate-models.js';
import { lentPool, type DepositTerms } from './deposit-rate.js';
import { asksDeposit, rateFacts } from './rate-facts.js';
import { networks } from './networks.js';
import { fluidLendingRate, applyFluidRates } from './fluid-rates.js';
import { matchesSupply, matchesBorrow, marketPair, limited, normalizeMarketToken, option, type Reader } from './market-readers.js';
import type { Asset, NetworkId } from '../src/types.js';
import { OWN_COIN } from '../src/networks.js';
const tokenAbi = parseAbi(['function asset() view returns (address)', 'function totalAssets() view returns (uint256)', 'function decimals() view returns (uint8)']);
const zero = '0x0000000000000000000000000000000000000000';
const poolCoin = (underlying: Address, network: NetworkId) => normalizeMarketToken(OWN_COIN, network) === underlying.toLowerCase() ? OWN_COIN : underlying;
export const readFluidMarkets: Reader = async (client, network, block, targets, warn) => {
  const config = networks[network].fluid, loanRates = createFluidLoanRates(client, network, block);
  const addresses = await client.readContract({ address: config.vault, abi: fluidMarketAbi, functionName: 'getAllVaultsAddresses', blockNumber: block });
  if (addresses.length > 1000) throw new Error('Too many vaults');
  const vaults = targets.some(t => t.borrowed) ? await limited([...addresses], async address => {
    const vault = await client.readContract({ address: config.vault, abi: fluidMarketAbi, functionName: 'getVaultEntireData', args: [address], blockNumber: block });
    if (vault.vault.toLowerCase() !== address.toLowerCase()) throw new Error('Wrong vault');
    const suppliesRequired = [vault.constantVariables.supplyToken.token0, ...(vault.isSmartCol ? [vault.constantVariables.supplyToken.token1] : [])].map(a => normalizeMarketToken(a, network));
    const borrowsRequired = [vault.constantVariables.borrowToken.token0, ...(vault.isSmartDebt ? [vault.constantVariables.borrowToken.token1] : [])].map(a => normalizeMarketToken(a, network));
    if (!targets.some(t=>t.discovery) && vault.isSmartCol && vault.isSmartDebt && sameTwoAssetBasket(suppliesRequired, borrowsRequired)) return [];
    const relevant = targets.filter(t => t.borrowed && suppliesRequired.some(a => matchesSupply(t, a)) && borrowsRequired.some(a => matchesBorrow(t, a)) && (t.discovery || suppliesRequired.every(a => t.allSupplies.includes(a)) && borrowsRequired.every(a => t.allBorrows.includes(a))));
    if (!relevant.length || vault.configs.collateralFactor === 0) return [];
    const makeAsset = (address: string, supplied: number, borrowed: number): Asset => ({ address, symbol: '', supplied, borrowed, priceUsd: null, collateral: supplied > 0, liquidationThreshold: null, liquidationPriceUsd: null });
    const supplies = suppliesRequired.map(a => makeAsset(a, 1, 0)), borrows = borrowsRequired.map(a => makeAsset(a, 0, 1));
    await applyFluidRates(client, config.dex, block, vault, supplies, borrows);
    const added = Number(vault.exchangePricesAndRates.borrowRateVault) / 1e4, raw = [vault.constantVariables.borrowToken.token0, vault.constantVariables.borrowToken.token1];
    const [liquidity, rooms, models] = await Promise.all([
      fluidMarketLiquidity(client, network, block, vault),
      vault.isSmartCol && relevant.some(t => !t.discovery) ? fluidPairRoom(client, network, block, vault.constantVariables.supply, suppliesRequired as Address[]) : new Map<string, Room>(),
      // A pair is charged the pool's rate plus the vault's own part. Without the pool's rate in it, the pair is lent without interest.
      Promise.all(borrows.map((b, i) => b.borrowRate?.apr == null ? null : loanRates(raw[i]!, b.borrowRate.apr, { pair: vault.isSmartDebt, magnifier: vault.configs.borrowRateMagnifier, withoutInterest: vault.isSmartDebt && Math.abs(b.borrowRate.apr - added) < 1e-9 }))),
    ]);
    return relevant.flatMap(t => supplies.filter(a=>matchesSupply(t,a.address)).flatMap(sa=>borrows.filter(a=>matchesBorrow(t,a.address)).flatMap(ba=>{
      const sr=sa.supplyRate?.apr,br=ba.borrowRate?.apr;
      if(sr==null||br==null){warn('Some Fluid vault rates are unavailable.');return [];}
      return [{...option(marketPair(t,sa.address,ba.address),'Fluid',network,block,address,`Vault ${vault.constantVariables.vaultId}`,sr,br,vault.configs.liquidationThreshold/10000,vault.isSmartCol||vault.isSmartDebt?'Smart-pool per-token interest component; excludes trading income. The full listed collateral and debt token baskets must be maintained. Borrow fees, limits and liquidity can affect entry.':'Current T1 vault rates after magnifiers. Borrow fees, vault limits and available liquidity must be checked before moving a loan.'),liquidity:liquidity.get(ba.address)??null,loanRate:models[borrows.indexOf(ba)]??null,...(t.discovery?{}:withRoom(rooms.get(sa.address))),url:`https://fluid.io/${networks[network].id}/borrowing/vaults/${vault.constantVariables.vaultId}`,...(t.discovery?{requiredTokens:{supplied:suppliesRequired,borrowed:borrowsRequired}}:{}),/* A vault that lends a pair counts its debt in shares of the pair, which says nothing about one coin. */...(vault.isSmartDebt?{}:rateFacts(t,{kind:'fluid',vault:address}))}];
    })));
  }, warn) : [];
  const deposits = targets.filter(t => !t.borrowed);
  /** Lenders get the interest of the coin's one pool. What Fluid pays on top is a fixed sum a year for all deposits together. */
  const depositTerms = async (fToken: Address, underlying: Address, apr: number): Promise<DepositTerms | null> => {
    // Fluid keeps one pool for a network's own coin and its wrapped form.
    const coin = poolCoin(underlying, network);
    const [model, raw, decimals] = await Promise.all([loanRates.pool(coin), client.readContract({ address: fToken, abi: tokenAbi, functionName: 'totalAssets', blockNumber: block }), client.readContract({ address: underlying, abi: tokenAbi, functionName: 'decimals', blockNumber: block })]);
    const pool = lentPool(model), interest = loanRates.supplyRate(coin), extra = interest === null ? 0 : apr - interest;
    return pool && interest !== null ? { pools: [pool], ...(extra > 1e-6 ? { bonus: { apr: extra, coins: Number(raw) / 10 ** decimals } } : {}) } : null;
  };
  const fTokens = deposits.length ? await client.readContract({ address: config.lending, abi: lendingResolverAbi, functionName: 'getAllFTokens', blockNumber: block }) : [];
  const lending = await limited([...fTokens], async (fToken: Address) => {
    const underlying = await client.readContract({ address: fToken, abi: tokenAbi, functionName: 'asset', blockNumber: block });
    const relevant = deposits.filter(t => matchesSupply(t, normalizeMarketToken(underlying, network)));
    if (!relevant.length || underlying.toLowerCase() === zero) return [];
    const rate = await fluidLendingRate(client, config.lending, fToken, block);
    if (rate.apr === null) { warn('Some Fluid lending rates are unavailable.'); return []; }
    const terms = asksDeposit(relevant, () => true) ? await depositTerms(fToken, underlying, rate.apr).catch(() => null) : null;
    return relevant.map(t => ({ ...option(marketPair(t,normalizeMarketToken(underlying,network)), 'Fluid', network, block, fToken, 'Lending deposit', rate.apr!, null, null), ...rateFacts(t, { kind: 'shares', vault: fToken }, terms) }));
  }, warn);
  return [...vaults.flat(), ...lending.flat()];
};
