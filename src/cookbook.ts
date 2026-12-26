import { cookbookMinimumAprPercent, cookbookSavingsBtcMinimumAprPercent, cookbookSavingsEthMinimumAprPercent } from './app-config';
import type { Asset, ChainName, Portfolio, Position } from './types';
import { annualizedNplApr, positionMonthlyInterest } from './monthly-interest';
import { inOneForm } from './simple-rate';
import { isBroken } from './risk-assessment';
import { OWN_COIN, ethNetworks, networkNames, portfolioNetwork } from './networks';
import { pendleChainIds } from './pendle-safety';
import tokenMatches from '../config/token-matches.json' with { type: 'json' };

// Only explicit configured chain/contract pairs establish cross-network identity.
const configuredAssetGroups = new Map<string, string>();
const configuredAssetClasses = new Map<string, { category: unknown; peg: unknown }>();
for (const [group, contracts] of Object.entries(tokenMatches as Record<string, Record<string, unknown>>)) {
  for (const [network, chain] of Object.entries(networkNames)) {
    const contract = contracts[network];
    if (typeof contract === 'string' && /^0x[\da-f]{40}$/i.test(contract)) {
      configuredAssetGroups.set(`${chain}:${contract.toLowerCase()}`, group);
      configuredAssetClasses.set(`${chain}:${contract.toLowerCase()}`, { category: contracts._category, peg: contracts._peg });
    }
  }
}
// Plain ETH, as Fluid lends it, is the same coin as WETH.
for (const chain of ethNetworks) {
  configuredAssetGroups.set(`${chain}:${OWN_COIN}`, 'WETH');
  configuredAssetClasses.set(`${chain}:${OWN_COIN}`, { category: tokenMatches.WETH._category, peg: tokenMatches.WETH._peg });
}
/** The coin's name in config/token-matches.json, the same on every network, or undefined for a contract that is not listed there. */
export const configuredAssetGroup = (chain: ChainName, address: string) => configuredAssetGroups.get(`${chain}:${address.toLowerCase()}`);
const chainNamesById = new Map(Object.entries(pendleChainIds).map(([network, id]) => [id, networkNames[network as keyof typeof networkNames]] as const));
/** Stablecoin / Savings stablecoin threshold, also the fallback for positions outside the pegged rules. */
export const COOKBOOK_MIN_APR = cookbookMinimumAprPercent / 100;
export const COOKBOOK_SAVINGS_ETH_MIN_APR = cookbookSavingsEthMinimumAprPercent / 100;
export const COOKBOOK_SAVINGS_BTC_MIN_APR = cookbookSavingsBtcMinimumAprPercent / 100;
export type CookbookAprRule = 'stablecoin' | 'savings-eth' | 'savings-btc' | 'other';
/**
 * Cookbook minimum APR by asset group, from exact configured chain/contract identities:
 * - every supply asset Stablecoin or Savings stablecoin → `minimumAprPercent`;
 * - every supply asset Savings ETH and every borrowed asset ETH or Savings ETH → `savingsEthMinimumAprPercent`;
 * - every supply asset Savings BTC and every borrowed asset BTC or Savings BTC → `savingsBtcMinimumAprPercent`;
 * - anything else (mixed, unconfigured, supply-only pegged) keeps `minimumAprPercent`.
 * Supply assets are the collateral when any collateral is supplied, matching Cookbook grouping.
 * Plain ETH, as Fluid lends it, counts as WETH.
 * Pendle tokens from the registry inherit their underlying asset's group (e.g. PT-wstETH counts as Savings ETH).
 */
export function cookbookAprRule(position: Pick<Position, 'assets'>, chain: ChainName): { rule: CookbookAprRule; minimumApr: number } {
  // Pendle PT/YT/SY/LP inherit the category and peg of Pendle's explicit underlying asset (exact chain + contract).
  const classOf = (asset: Position['assets'][number]) => {
    const underlying = asset.pendleReference?.underlyingAsset, underlyingChain = underlying && chainNamesById.get(underlying.chainId);
    return underlyingChain ? configuredAssetClasses.get(`${underlyingChain}:${underlying.address.toLowerCase()}`) : configuredAssetClasses.get(`${chain}:${asset.address.toLowerCase()}`);
  };
  const collateralOnly = position.assets.some(a => a.collateral && finite(a.supplied) && a.supplied > 0);
  const supplies = position.assets.filter(a => finite(a.supplied) && a.supplied > 0 && (!collateralOnly || a.collateral)).map(classOf);
  const borrows = position.assets.filter(a => finite(a.borrowed) && a.borrowed > 0).map(classOf);
  if (supplies.length && supplies.every(c => c?.category === 'Stablecoin' || c?.category === 'Savings stablecoin')) return { rule: 'stablecoin', minimumApr: COOKBOOK_MIN_APR };
  const pegged = (supply: string, borrow: string) => supplies.length > 0 && borrows.length > 0 && supplies.every(c => c?.peg === supply) && borrows.every(c => c?.peg === borrow || c?.peg === supply);
  if (pegged('Savings ETH', 'ETH')) return { rule: 'savings-eth', minimumApr: COOKBOOK_SAVINGS_ETH_MIN_APR };
  if (pegged('Savings BTC', 'BTC')) return { rule: 'savings-btc', minimumApr: COOKBOOK_SAVINGS_BTC_MIN_APR };
  return { rule: 'other', minimumApr: COOKBOOK_MIN_APR };
}
/** Position APR must be strictly above the minimum of its asset group. */
export const qualifiesForCookbookApr = (apr: number, position: Pick<Position, 'assets'>, chain: ChainName) => apr > cookbookAprRule(position, chain).minimumApr + 1e-12;
export interface CookbookPosition {
  snapshotAt: string; blockNumber?: string | null; apr: number; netValueUsd: number; monthlyNplUsd: number;
  verification: 'verified' | 'unavailable'; position: Position;
}
/** What `cookbookPositions` leaves out of a saved rate. Never saved. */
export interface EndedRewards { names: string[]; /** The last day one of them paid. */ endedAt: string; /** The rate as it was saved. */ savedApr: number }
export interface CookbookScope {
  protocolId: string; protocolName: string; chain: ChainName;
  checkedAt: string; blockNumber: string | null; complete: boolean; positions: CookbookPosition[];
}
export interface CookbookFile {
  schemaVersion: 1; minimumApr: number; updatedAt: string | null;
  wallets: { address: string; scopes: CookbookScope[] }[];
}
export interface CookbookResponse {
  data: CookbookFile; persistence: { mode: 'github' | 'local'; synced: boolean; message?: string };
}
export const emptyCookbook = (): CookbookFile => ({ schemaVersion: 1, minimumApr: COOKBOOK_MIN_APR, updatedAt: null, wallets: [] });
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
export const hasCookbookEligibleHealth = (position: Position): boolean => finite(position.healthFactor) && position.healthFactor > 1;
function filterCookbookHealth(file: CookbookFile): CookbookFile {
  const result = structuredClone(file);
  for (const wallet of result.wallets) for (const scope of wallet.scopes) scope.positions = scope.positions.filter(p => hasCookbookEligibleHealth(p.position));
  return result;
}
const date = (s: unknown): s is string => typeof s === 'string' && Number.isFinite(Date.parse(s));
const address = (s: unknown): s is string => typeof s === 'string' && /^0x[\da-f]{40}$/i.test(s) && !/^0x0{40}$/i.test(s);
function newer(a: Pick<CookbookScope, 'checkedAt' | 'blockNumber'>, b: Pick<CookbookScope, 'checkedAt' | 'blockNumber'>) {
  if (a.blockNumber !== null && b.blockNumber !== null && BigInt(a.blockNumber) !== BigInt(b.blockNumber)) return BigInt(a.blockNumber) > BigInt(b.blockNumber);
  return Date.parse(a.checkedAt) > Date.parse(b.checkedAt);
}
const scopeKey = (s: CookbookScope) => `${s.chain}:${s.protocolId}`;
export function parseCookbook(value: unknown): CookbookFile {
  const f = value as CookbookFile;
  if (!f || f.schemaVersion !== 1 || !finite(f.minimumApr) || f.minimumApr < 0 || !Array.isArray(f.wallets) || f.updatedAt !== null && !date(f.updatedAt)) throw new Error('Invalid Cookbook file');
  const wallets = new Set<string>();
  for (const w of f.wallets) {
    if (!address(w.address) || !Array.isArray(w.scopes) || wallets.has(w.address.toLowerCase())) throw new Error('Invalid Cookbook wallet');
    wallets.add(w.address.toLowerCase()); const scopes = new Set<string>();
    for (const s of w.scopes) {
      if (!Object.values(networkNames).includes(s.chain) || typeof s.protocolId !== 'string' || !s.protocolId || typeof s.protocolName !== 'string' || !date(s.checkedAt) || !Array.isArray(s.positions) || typeof s.complete !== 'boolean' || s.blockNumber !== null && !/^\d+$/.test(s.blockNumber) || scopes.has(scopeKey(s))) throw new Error('Invalid Cookbook scope');
      scopes.add(scopeKey(s)); const positions = new Set<string>();
      for (const p of s.positions) {
        if (!date(p.snapshotAt) || !finite(p.apr) || !finite(p.netValueUsd) || p.netValueUsd <= 0 || !finite(p.monthlyNplUsd) || !['verified', 'unavailable'].includes(p.verification) || !p.position || typeof p.position.id !== 'string' || typeof p.position.label !== 'string' || !Array.isArray(p.position.assets) || !Array.isArray(p.position.notes) || positions.has(p.position.id.toLowerCase())) throw new Error('Invalid Cookbook position');
        positions.add(p.position.id.toLowerCase());
      }
    }
  }
  return filterCookbookHealth(f);
}
/** Replace only the scopes actually checked; unread data never proves a position disappeared. */
export function updateCookbook(file: CookbookFile, portfolio: Portfolio, options: { positionOnly?: boolean } = {}): CookbookFile {
  if (!address(portfolio.address)) throw new Error('Invalid snapshot wallet');
  const result = { ...filterCookbookHealth(file), minimumApr: COOKBOOK_MIN_APR }, walletAddress = portfolio.address.toLowerCase();
  let wallet = result.wallets.find(w => w.address.toLowerCase() === walletAddress);
  const next = new Map((wallet?.scopes ?? []).map(s => [scopeKey(s), s]));
  for (const protocol of portfolio.protocols) {
    const chain = protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)];
    const snapshot = portfolio.networks?.find(n => n.chain === chain);
    const checkedAt = snapshot?.updatedAt ?? portfolio.updatedAt;
    if (!date(checkedAt)) continue;
    const key = `${chain}:${protocol.id}`, previous = next.get(key);
    const blockNumber = snapshot?.blockNumber ?? portfolio.blockNumber;
    if (previous && newer(previous, { checkedAt, blockNumber })) continue;
    const complete = !options.positionOnly && (protocol.status === 'ok' && protocol.balanceDiscoveryComplete !== false || protocol.balanceDiscoveryComplete === true);
    const positions = new Map((previous?.positions ?? []).map(p => [p.position.id.toLowerCase(), { ...p, blockNumber: p.blockNumber ?? previous?.blockNumber ?? null, verification: options.positionOnly ? p.verification : 'unavailable' as const } as CookbookPosition]));
    const seen = new Set<string>();
    for (const position of protocol.positions) {
      const id = position.id.toLowerCase(); seen.add(id);
      // A failed placeholder is not a new health assessment or proof of closure.
      if (protocol.status !== 'ok' && position.assets.length === 0 && position.suppliedUsd === null && position.debtUsd === null && !isBroken(protocol.id, position)) continue;
      if (!hasCookbookEligibleHealth(position) || isBroken(protocol.id, position)) { positions.delete(id); continue; }
      const net = finite(position.suppliedUsd) && finite(position.debtUsd) ? position.suppliedUsd - position.debtUsd : null;
      const monthly = positionMonthlyInterest(position).nplUsd;
      const apr = annualizedNplApr(monthly, net);
      if (position.assets.length && position.assets.every(a => a.supplied === 0 && a.borrowed === 0) || finite(net) && net <= 0) { positions.delete(id); continue; }
      if (!finite(apr) || !finite(monthly) || !finite(net)) continue;
      if (!qualifiesForCookbookApr(apr, position, chain)) { positions.delete(id); continue; }
      positions.set(id, { snapshotAt: checkedAt, blockNumber: snapshot?.blockNumber ?? portfolio.blockNumber, apr, netValueUsd: net, monthlyNplUsd: monthly, verification: 'verified', position: structuredClone(position) });
    }
    if (complete) for (const id of positions.keys()) if (!seen.has(id)) positions.delete(id);
    if (previous || positions.size) next.set(key, { protocolId: protocol.id, protocolName: protocol.name, chain, checkedAt, blockNumber: blockNumber ?? previous?.blockNumber ?? null, complete, positions: [...positions.values()] });
  }
  if (!next.size) return result;
  if (!wallet) { wallet = { address: walletAddress, scopes: [] }; result.wallets.push(wallet); }
  wallet.scopes = [...next.values()].sort((a, b) => scopeKey(a).localeCompare(scopeKey(b)));
  result.wallets.sort((a, b) => a.address.localeCompare(b.address));
  result.updatedAt = result.wallets.flatMap(w => w.scopes.map(s => s.checkedAt)).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
  return result;
}
/** Per-scope timestamps and empty scopes preserve deletions when servers race or restart. */
export function mergeCookbooks(a: CookbookFile, b: CookbookFile): CookbookFile {
  const out = { ...structuredClone(a), minimumApr: COOKBOOK_MIN_APR };
  for (const wallet of b.wallets) {
    let existing = out.wallets.find(w => w.address.toLowerCase() === wallet.address.toLowerCase());
    if (!existing) { out.wallets.push(structuredClone(wallet)); continue; }
    for (const scope of wallet.scopes) {
      const index = existing.scopes.findIndex(s => scopeKey(s) === scopeKey(scope));
      if (index < 0) existing.scopes.push(structuredClone(scope));
      else if (newer(scope, existing.scopes[index])) existing.scopes[index] = structuredClone(scope);
    }
    existing.scopes.sort((x, y) => scopeKey(x).localeCompare(scopeKey(y)));
  }
  out.wallets.sort((x, y) => x.address.localeCompare(y.address));
  out.updatedAt = out.wallets.flatMap(w => w.scopes.map(s => s.checkedAt)).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
  return filterCookbookHealth(out);
}
/** An older snapshot with the rate of its PTs in today's form (Manifest rule 95). */
function withSimpleRates(saved: CookbookPosition): CookbookPosition {
  const assets = saved.position.assets.map(inOneForm); if (assets.every((a, i) => a === saved.position.assets[i])) return saved;
  const position = { ...saved.position, assets }, monthlyNplUsd = positionMonthlyInterest(position).nplUsd, apr = annualizedNplApr(monthlyNplUsd, saved.netValueUsd);
  return finite(monthlyNplUsd) && finite(apr) ? { ...saved, position, monthlyNplUsd, apr } : saved;
}
/** A saved rate without the Merkl programmes that have ended since. The saved file keeps them, and older snapshots do not know the end. */
function withoutEnded(saved: CookbookPosition, now: number): CookbookPosition & { ended?: EndedRewards } {
  const over = (c: { endsAt?: string }) => !!c.endsAt && Date.parse(c.endsAt) <= now;
  const gone = saved.position.assets.flatMap(a => [a.merklSupplyRate, a.merklBorrowRate]).flatMap(r => r?.components ?? []).filter(over);
  if (!gone.length) return saved;
  const without = (rate: Asset['merklSupplyRate']) => { const components = rate?.components.filter(c => !over(c)); return rate && components?.length ? { ...rate, apr: components.reduce((sum, c) => sum + c.appliedApr, 0), components } : undefined; };
  const position = { ...saved.position, assets: saved.position.assets.map(a => ({ ...a, merklSupplyRate: without(a.merklSupplyRate), merklBorrowRate: without(a.merklBorrowRate) })) };
  const monthlyNplUsd = positionMonthlyInterest(position).nplUsd, apr = annualizedNplApr(monthlyNplUsd, saved.netValueUsd);
  if (!finite(monthlyNplUsd) || !finite(apr)) return saved;
  return { ...saved, position, monthlyNplUsd, apr, ended: { names: [...new Set(gone.map(c => c.name))], endedAt: gone.map(c => c.endsAt!).sort().at(-1)!, savedApr: saved.apr } };
}
export function cookbookPositions(file: CookbookFile, now = Date.now()) {
  return file.wallets.flatMap(w => w.scopes.flatMap(s => s.positions.map(p => withoutEnded(withSimpleRates(p), now)).filter(p => qualifiesForCookbookApr(p.apr, p.position, s.chain) && hasCookbookEligibleHealth(p.position)).map(p => ({ ...p, address: w.address, protocolId: s.protocolId, protocolName: s.protocolName, chain: s.chain, checkedAt: s.checkedAt, blockNumber: p.blockNumber ?? s.blockNumber })))).sort((a, b) => b.apr - a.apr || b.netValueUsd - a.netValueUsd);
}

/** Group collateral/debt asset sets, using supplied assets when collateral is unavailable. */
export function cookbookPositionGroups(entries: ReturnType<typeof cookbookPositions>) {
  type Entry = typeof entries[number];
  type GroupAsset = { id: string; symbol: string; address: string; chain: ChainName };
  const groups = new Map<string, { id: string; label: string; supplies: GroupAsset[]; borrows: GroupAsset[]; entries: Entry[] }>();
  for (const entry of entries) {
    const side = (field: 'supplied' | 'borrowed') => {
      const assets = new Map<string, GroupAsset>();
      const collateralOnly = field === 'supplied' && entry.position.assets.some(a => a.collateral && finite(a.supplied) && a.supplied > 0);
      for (const asset of entry.position.assets) {
        if (!finite(asset[field]) || asset[field] <= 0 || collateralOnly && !asset.collateral) continue;
        const contract = `${entry.chain}:${asset.address.toLowerCase()}`;
        const group = configuredAssetGroups.get(contract);
        const id = group === undefined ? `contract:${contract}` : `configured:${group}`;
        assets.set(id, { id, symbol: asset.symbol, address: asset.address, chain: entry.chain });
      }
      return [...assets.values()].sort((a, b) => a.id.localeCompare(b.id));
    };
    const supplies = side('supplied'), borrows = side('borrowed');
    const id = JSON.stringify([supplies.map(asset => asset.id), borrows.map(asset => asset.id)]);
    const group = groups.get(id) ?? {
      id,
      label: `${supplies.map(asset => asset.symbol).join(' + ') || 'No supplied assets'} / ${borrows.map(asset => asset.symbol).join(' + ') || 'No borrowed assets'}`,
      supplies, borrows,
      entries: [],
    };
    group.entries.push(entry);
    groups.set(id, group);
  }
  for (const group of groups.values()) group.entries.sort((a, b) => b.apr - a.apr || b.netValueUsd - a.netValueUsd);
  return [...groups.values()].sort((a, b) => b.entries[0].apr - a.entries[0].apr || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
}

/** Configured cross-chain identities count once; unknown contracts stay separate. */
export function cookbookSuppliedAssets(entries: ReturnType<typeof cookbookPositions>) {
  type NetworkAsset = { address: string; symbol: string; chain: ChainName; intrinsicApr: number | null; snapshotAt: string };
  const assets = new Map<string, NetworkAsset>();
  const positions = new Map<string, Set<string>>();
  const groupKey = (chain: ChainName, address: string) => {
    const contract = `${chain}:${address.toLowerCase()}`, configured = configuredAssetGroups.get(contract);
    return configured === undefined ? `contract:${contract}` : `configured:${configured}`;
  };
  for (const entry of entries) for (const asset of entry.position.assets) {
    if (!finite(asset.supplied) || asset.supplied <= 0 || typeof asset.address !== 'string' || !asset.address) continue;
    const group = groupKey(entry.chain, asset.address);
    const seen = positions.get(group) ?? new Set<string>();
    seen.add(JSON.stringify([entry.address.toLowerCase(), entry.chain, entry.protocolId, entry.position.id.toLowerCase()]));
    positions.set(group, seen);
    const key = `${entry.chain}:${asset.address.toLowerCase()}`;
    const previous = assets.get(key);
    if (previous && Date.parse(previous.snapshotAt) >= Date.parse(entry.snapshotAt)) continue;
    // PT appreciation is stored as the base supply rate. Ordinary lending
    // interest and rewards are not intrinsic yield and must not enter this list.
    const rate = asset.supplyRate?.pendlePt ? asset.supplyRate : asset.intrinsicSupplyRate;
    assets.set(key, { address: asset.address.toLowerCase(), symbol: asset.symbol, chain: entry.chain, intrinsicApr: rate ? finite(rate.apr) ? rate.apr : null : 0, snapshotAt: entry.snapshotAt });
  }
  const groups = new Map<string, NetworkAsset[]>();
  for (const asset of assets.values()) {
    const key = groupKey(asset.chain, asset.address);
    groups.set(key, [...(groups.get(key) ?? []), asset]);
  }
  return [...groups].map(([id, networks]) => {
    networks.sort((a, b) => Date.parse(b.snapshotAt) - Date.parse(a.snapshotAt) || a.chain.localeCompare(b.chain));
    return { ...networks[0], id, positionCount: positions.get(id)?.size ?? 0, additionalNetworks: networks.slice(1) };
  }).sort((a, b) => a.intrinsicApr === null && b.intrinsicApr !== null ? 1 : b.intrinsicApr === null && a.intrinsicApr !== null ? -1 : (b.intrinsicApr ?? 0) - (a.intrinsicApr ?? 0) || a.symbol.localeCompare(b.symbol) || a.id.localeCompare(b.id));
}
