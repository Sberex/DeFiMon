import config from '../config/token-matches.json' with { type: 'json' };
import evmChains from '../config/evm-chains.json' with { type: 'json' };
import { positionMonthlyInterest, annualizedNplApr } from './monthly-interest';
import type { PendleBaseAsset } from './pendle-safety';
import { networkNames, portfolioNetwork } from './networks';
import type { ChainName, Portfolio, TokenCategory } from './types';
interface Identity { group: string; category: TokenCategory }
const identities = new Map<string, Identity>(), chainIdentities = new Map<string, Identity>();
for (const [group, entry] of Object.entries(config)) for (const [network, chain] of Object.entries(networkNames)) {
  const value = (entry as Record<string, unknown>)[network];
  if (typeof value === 'string' && /^0x[\da-f]{40}$/i.test(value)) identities.set(`${chain}:${value.toLowerCase()}`, { group, category: entry._category === 'Stablecoin' || entry._category === 'Savings stablecoin' ? entry._category : 'Other' });
}
for (const [group, entry] of Object.entries(config)) for (const [network, chain] of Object.entries(evmChains)) {
  const address = (entry as Record<string, unknown>)[network];
  if (typeof address === 'string' && /^0x[\da-f]{40}$/i.test(address)) chainIdentities.set(`${chain.chainId}:${address.toLowerCase()}`, { group, category: entry._category === 'Stablecoin' || entry._category === 'Savings stablecoin' ? entry._category : 'Other' });
}
export interface NetPositionAsset {
  key: string; chain: ChainName; address: string; symbol: string; group?: string; category: TokenCategory; inheritedFrom?: string; classificationUnavailable?: boolean;
  suppliedUsd: number; borrowedUsd: number; walletUsd: number; unpricedSupplied: number; unpricedBorrowed: number; unpricedWallet: number; locations: string[];
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
export function netPositionSummary(portfolio: Portfolio, pendleBases: Map<string, PendleBaseAsset> = new Map()) {
  const assets = new Map<string, NetPositionAsset>();
  let incomplete = portfolio.networks?.some(n => n.status === 'error') ?? false;
  let netLbsUsd = 0, netLbsIncomplete = incomplete, monthlyLbsKnown = 0, monthlyLbsCount = 0, missingLbsNpl = false, lbsValuesUnavailable = false;
  const get = (chain: ChainName, address: string, symbol: string) => {
    const contract = address === 'native' && chain === 'Arc' ? config.USDC.arc : address.toLowerCase();
    const key = `${chain}:${contract.toLowerCase()}`, base = pendleBases.get(key);
    const identity = base ? chainIdentities.get(`${base.chainId}:${base.address.toLowerCase()}`) : identities.get(key);
    const classificationUnavailable = !base && /^(?:PT|YT)(?:[-\s]|$)/i.test(symbol);
    if (!assets.has(key)) assets.set(key, { key, chain, address: contract, symbol, group: identity?.group, category: identity?.category ?? 'Other', inheritedFrom: base?.symbol, classificationUnavailable, suppliedUsd: 0, borrowedUsd: 0, walletUsd: 0, unpricedSupplied: 0, unpricedBorrowed: 0, unpricedWallet: 0, locations: [] });
    return assets.get(key)!;
  };
  for (const protocol of portfolio.protocols) {
    if (protocol.status !== 'ok' || protocol.balanceDiscoveryComplete === false) { incomplete = true; netLbsIncomplete = true; }
    for (const position of protocol.positions) {
      const chain = protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)];
      const collateral = position.assets.filter(a => a.collateral && (a.collateralSupplied ?? a.supplied) > 0);
      const classified = collateral.map(a => get(chain, a.address, a.symbol));
      const hasOtherCollateral = classified.some(a => !a.classificationUnavailable && a.category === 'Other');
      if (collateral.length && !hasOtherCollateral && classified.some(a => a.classificationUnavailable)) netLbsIncomplete = true;
      const lbsEligible = collateral.length > 0 && classified.every(a => !a.classificationUnavailable && a.category !== 'Other');
      if (lbsEligible) {
        const monthly = positionMonthlyInterest(position).nplUsd;
        if (monthly !== null && Number.isFinite(monthly)) { monthlyLbsKnown += monthly; monthlyLbsCount++; }
        else missingLbsNpl = true;
      }
      if (lbsEligible) for (const asset of position.assets) {
        if (!(asset.supplied > 0 || asset.borrowed > 0)) continue;
        const identity = get(chain, asset.address, asset.symbol);
        if (identity.classificationUnavailable) { netLbsIncomplete = true; lbsValuesUnavailable = true; continue; }
        if (identity.category === 'Other') continue;
        for (const side of ['supplied', 'borrowed'] as const) {
          if (asset[side] === 0) continue;
          const value = finite(asset[side]) && finite(asset.priceUsd) ? asset[side] * asset.priceUsd : null;
          if (value !== null && finite(value)) netLbsUsd += (side === 'supplied' ? 1 : -1) * value;
          else { netLbsIncomplete = true; lbsValuesUnavailable = true; }
        }
      }
      if (position.assets.length === 0 && ((position.suppliedUsd ?? 0) > 0 || (position.debtUsd ?? 0) > 0)) { incomplete = true; netLbsIncomplete = true; }
      for (const asset of position.assets) {
        if (!(asset.supplied > 0 || asset.borrowed > 0)) continue;
        const row = get(protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)], asset.address, asset.symbol);
        row.locations.push(`${protocol.name} · ${position.label}`);
        for (const side of ['supplied', 'borrowed'] as const) {
          const amount = asset[side]; if (amount === 0) continue;
          const value = finite(amount) && finite(asset.priceUsd) ? amount * asset.priceUsd : null;
          if (value !== null && finite(value)) row[`${side}Usd`] += value;
          else { row[side === 'supplied' ? 'unpricedSupplied' : 'unpricedBorrowed']++; incomplete = true; }
        }
      }
    }
  }
  for (const wallet of portfolio.wallets ?? []) {
    if (wallet.status !== 'ok' || wallet.unpricedCount > 0 || wallet.interestDiscoveryComplete === false) incomplete = true;
    const seen = new Set<string>();
    for (const token of wallet.tokens) {
      if (token.excludedReason || token.balance === 0 || token.valueUsd === 0 && token.balance == null) continue;
      const row = get(wallet.chain, token.address, token.symbol);
      if (seen.has(row.key)) continue; seen.add(row.key);
      if (finite(token.valueUsd)) row.walletUsd += token.valueUsd; else { row.unpricedWallet++; incomplete = true; }
    }
  }
  const rows = [...assets.values()].sort((a, b) => a.symbol.localeCompare(b.symbol) || a.chain.localeCompare(b.chain) || a.address.localeCompare(b.address));
  if (rows.some(r => r.classificationUnavailable && (r.suppliedUsd > 0 || r.borrowedUsd > 0 || r.walletUsd > 0 || r.unpricedSupplied + r.unpricedBorrowed + r.unpricedWallet > 0))) incomplete = true;
  const buckets = (['Stablecoin', 'Savings stablecoin', 'Other'] as const).map(category => ({ category, suppliedUsd: rows.filter(r => !r.classificationUnavailable && r.category === category).reduce((s, r) => s + r.suppliedUsd, 0), borrowedUsd: rows.filter(r => !r.classificationUnavailable && r.category === category).reduce((s, r) => s + r.borrowedUsd, 0), walletUsd: rows.filter(r => !r.classificationUnavailable && r.category === category).reduce((s, r) => s + r.walletUsd, 0) }));
  const contribution = (row: {category: TokenCategory; suppliedUsd: number; borrowedUsd: number; walletUsd: number}) => (row.category === 'Other' ? -1 : 1) * (row.suppliedUsd - row.borrowedUsd + row.walletUsd);
  const monthlyLbsNplUsd = monthlyLbsCount > 0 ? monthlyLbsKnown : missingLbsNpl ? null : 0;
  const monthlyLbsIncomplete = netLbsIncomplete || missingLbsNpl;
  const lbsApr = missingLbsNpl || lbsValuesUnavailable ? null : annualizedNplApr(monthlyLbsNplUsd, netLbsUsd);
  return { monthlyLbsNplUsd, monthlyLbsIncomplete, lbsApr, netLbsUsd, netLbsIncomplete, rows: rows.map(r => ({...r, contributionUsd: r.classificationUnavailable ? null : contribution(r)})), buckets, stablecoinLeverageUsd: buckets.filter(b => b.category !== 'Other').reduce((s, b) => s + b.suppliedUsd - b.borrowedUsd + b.walletUsd, 0), netUsd: buckets.reduce((s, b) => s + contribution(b), 0), incomplete };
}
