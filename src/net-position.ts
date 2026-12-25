import config from '../config/token-matches.json' with { type: 'json' };
import evmChains from '../config/evm-chains.json' with { type: 'json' };
import { positionMonthlyInterest, annualizedNplApr } from './monthly-interest';
import type { PendleBaseAsset } from './pendle-safety';
import { exchangeCompanies, exchangeNames, exchangeNetworks, settledCoins } from './exchanges';
import { networkNames, portfolioNetwork, type PlaceName } from './networks';
import type { ChainName, Portfolio, TokenCategory } from './types';
import { shareName } from './yieldbasis';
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
  key: string; /** Where it is. An exchange counts as a chain of its own. */ chain: PlaceName; /** Empty on an exchange, which keeps the coins in accounts of its own. */ address: string; symbol: string; group?: string; category: TokenCategory; inheritedFrom?: string; classificationUnavailable?: boolean;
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
  // Pools with a loan inside: the whole amount of the coin moves with its price, and the loan stays (Manifest rule 54).
  for (const r of portfolio.liquidity ?? []) for (const p of r.positions) if (p.loan) {
    if (p.liquidityUsd === null) { incomplete = true; continue; }
    for (const t of p.tokens) if (t.balance) { const row = get(r.chain, t.address, t.symbol), owed = t.balance < 0; row.locations.push(`${r.name} · ${shareName(p)}${owed ? ' (part of the pool’s loan)' : ''}`); row[owed ? 'borrowedUsd' : 'suppliedUsd'] += Math.abs(t.valueUsd ?? 0); }
  }
  // Coins, loans and staked HYPE on Hyperliquid. Open trading positions and vault shares are neither owned nor owed coins.
  const exchange = portfolio.hyperliquid, rate = exchange?.usdcUsd ?? null; if (exchange && exchange.status !== 'ok') incomplete = true;
  const onExchange = (symbol: string, contract: string | null) => {
    const key = `Hyperliquid:${symbol}`, identity = identities.get(`HyperEVM:${(symbol === 'USDC' ? config.USDC.hyperevm : contract ?? '').toLowerCase()}`);
    if (!assets.has(key)) assets.set(key, { key, chain: 'Hyperliquid', address: '', symbol, group: identity?.group, category: identity?.category ?? 'Other', suppliedUsd: 0, borrowedUsd: 0, walletUsd: 0, unpricedSupplied: 0, unpricedBorrowed: 0, unpricedWallet: 0, locations: [] });
    return assets.get(key)!;
  };
  for (const account of exchange?.accounts ?? []) {
    const where = `Hyperliquid${account.name ? ` · ${account.name}` : ''}`;
    const put = (symbol: string, contract: string | null, side: 'wallet' | 'supplied' | 'borrowed', usdc: number | null, place?: string) => {
      const row = onExchange(symbol, contract); if (place) row.locations.push(`${where} · ${place}`);
      if (usdc !== null && rate !== null) row[`${side}Usd`] += usdc * rate; else { row[side === 'wallet' ? 'unpricedWallet' : side === 'supplied' ? 'unpricedSupplied' : 'unpricedBorrowed']++; incomplete = true; }
    };
    if (account.perpUsdc) put('USDC', null, 'wallet', account.perpUsdc, 'Trading account');
    for (const b of account.balances) if (b.amount) { const owed = b.amount < 0; put(b.symbol, b.evmAddress, owed ? 'borrowed' : 'wallet', b.valueUsdc === null ? null : Math.abs(b.valueUsdc), owed ? 'Loan' : undefined); }
    // A portfolio-margin account shows its loans inside its balances already.
    if (account.mode !== 'portfolio-margin') for (const l of account.loans) { if (l.supplied) put(l.symbol, l.evmAddress, 'supplied', l.suppliedUsdc, 'Lending'); if (l.borrowed) put(l.symbol, l.evmAddress, 'borrowed', l.borrowedUsdc, 'Loan'); }
    if (account.staked && account.staked.amount + account.staked.leaving > 0) put('HYPE', null, 'supplied', account.staked.valueUsdc, 'Staked HYPE');
  }
  // The same on the other exchanges. The result of open trades is paid out in the account's dollar coin.
  for (const r of portfolio.exchanges ?? []) {
    if (r.status !== 'ok') incomplete = true;
    const chain = exchangeNames[r.exchange], put = (symbol: string, address: string | null, stable: boolean, side: 'wallet' | 'supplied' | 'borrowed', usd: number | null, place?: string) => {
      // One coin is one row, also when an exchange keeps it on two networks.
      const key = `${chain}:${symbol}`, known = address ? identities.get(`${exchangeNetworks[r.exchange]}:${address}`) : undefined;
      if (!assets.has(key)) assets.set(key, { key, chain, address: '', symbol, group: known?.group, category: known?.category ?? (stable ? 'Stablecoin' : 'Other'), suppliedUsd: 0, borrowedUsd: 0, walletUsd: 0, unpricedSupplied: 0, unpricedBorrowed: 0, unpricedWallet: 0, locations: [] });
      const row = assets.get(key)!; if (known && !row.group) { row.group = known.group; row.category = known.category; } if (place) row.locations.push(`${exchangeCompanies[r.exchange]} · ${place}`);
      if (usd !== null) row[`${side}Usd`] += usd; else { row[side === 'wallet' ? 'unpricedWallet' : side === 'supplied' ? 'unpricedSupplied' : 'unpricedBorrowed']++; incomplete = true; }
    };
    for (const a of r.accounts) for (const c of settledCoins(a)) if (c.amount) { const owed = c.amount < 0; put(c.symbol, c.address, c.stable, owed ? 'borrowed' : 'wallet', c.valueUsd === null ? null : Math.abs(c.valueUsd), owed ? 'Loan' : a.name ?? undefined); }
    for (const s of r.shares) if (s.kind === 'stake') put(s.coin, null, false, 'supplied', s.valueUsd, s.name); else for (const h of s.holds ?? []) put(h.symbol, h.address, h.stable, 'supplied', h.usd, s.name);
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
