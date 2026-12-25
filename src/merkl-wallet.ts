/**
 * The Merkl rewards of one wallet: which places its money takes, and what every matching programme pays there
 * (docs/merkl-rewards-specification.md). The server uses the places to pick programmes from its list, and every
 * page, script and plugin uses the same matching to add the rewards to the rates.
 */
import settings from '../config/config.json' with { type: 'json' };
import { countOnce, rateWith, type MerklProgramme, type RewardSide } from './merkl-programmes';
import { networkNames, networkOrder, portfolioNetwork } from './networks';
import type { PoolMerkl, PoolPosition } from './pools';
import { allPools } from './uniswap';
import type { Asset, ChainName, MerklAprQuote, MerklRewards, Portfolio, Position, ProtocolResult, WalletToken } from './types';

export const chainNumbers: Record<ChainName, number> = { Ethereum: 1, Plasma: 9745, Arbitrum: 42161, Base: 8453, 'Binance Smart Chain': 56, Arc: 5042, Monad: 143, Avalanche: 43114, HyperEVM: 999, 'Robinhood Chain': 4663, Polygon: 137, Optimism: 10 };
export const chainOfNumber = (id: number): ChainName | null => networkOrder.map(n => networkNames[n]).find(name => chainNumbers[name] === id) ?? null;
/** What the server attaches to a wallet check: the programmes at its places, and whether each network's list was read. */
export interface WalletMerkl {
  networks: { chain: ChainName; status: 'ok' | 'old' | 'missing'; readAt: string | null }[];
  programmes: MerklProgramme[];
  /** What Merkl paid this wallet on the last full day for each pool programme, by Merkl's number of its page. */
  paid?: { opportunity: string; day: string; usd: number }[];
}

const low = (v: string) => v.toLowerCase();
type Part = { side: RewardSide; places: string[]; amount: number };
type Places = (chain: number, position: Position, asset: Asset) => Part[];
const supply = (places: string[], amount: number): Part => ({ side: 'supply', places: places.map(p => `${p}|supply`), amount });
const borrow = (places: string[], amount: number): Part => ({ side: 'borrow', places: places.map(p => `${p}|borrow`), amount });
/** A share token stands for the whole deposit: its address is in the position's receipts, its vault or its id. */
const shares: Places = (c, p, a) => {
  const known = [...(p.receiptTokens ?? []), p.vault?.address, p.marketAddress, /(0x[\da-f]{40})$/i.exec(p.id)?.[1]].filter((v): v is string => !!v);
  return [supply([...new Set(known.map(low))].map(v => `token:${c}:${v}`), a.supplied)];
};
/** Aave v3 and the lenders built from it: a pool and a coin. Rewards for loans leave out the old stable-rate debt. */
const pool: Places = (c, p, a) => !p.marketAddress ? [] : [supply([`aave3:${c}:${low(p.marketAddress)}:${low(a.address)}`], a.supplied), borrow([`aave3:${c}:${low(p.marketAddress)}:${low(a.address)}`], a.aaveVariableBorrowed ?? a.borrowed)];
/** Morpho and the lenders built from it: a market with a long number, or a vault. */
const morpho: Places = (c, p, a) => {
  const id = /-market-(0x[\da-f]{64})$/i.exec(p.id)?.[1]; if (!id) return shares(c, p, a);
  const pledged = a.collateral ? Math.min(a.collateralSupplied ?? a.supplied, a.supplied) : 0, market = `morpho:${c}:${low(id)}`;
  return [supply([`${market}:collateral`], pledged), supply([`${market}:loan`], a.supplied - pledged), borrow([`${market}:debt`], a.borrowed)];
};
/** One entry for every lender that a wallet check reads. A lender without an entry fails a test, so its rewards can't be forgotten. */
const placesOf: Record<string, Places> = {
  'aave-v3': pool, 'aave-horizon': pool,
  spark: (c, p, a) => /-main$/.test(p.id) ? pool(c, p, a) : morpho(c, p, a),
  'aave-v4': (c, p, a) => (a.v4Reserves ?? []).flatMap(r => {
    const at = [`aave4-hub:${c}:${low(r.hub)}:${r.assetId}`, ...(p.marketAddress ? [`aave4-spoke:${c}:${low(p.marketAddress)}:${low(r.hub)}:${r.assetId}`] : [])];
    return [supply(at, r.supplied), borrow(at, r.borrowed)];
  }),
  morpho, lista: morpho, 'lido-lend': morpho,
  euler: (c, p, a) => (a.eulerVaults ?? (p.receiptTokens?.length === 1 ? [{ address: p.receiptTokens[0], supplied: a.supplied, borrowed: a.borrowed }] : [])).flatMap(v => [supply([`euler:${c}:${low(v.address)}`, `token:${c}:${low(v.address)}`], v.supplied), borrow([`euler:${c}:${low(v.address)}`], v.borrowed)]),
  fluid: (c, p, a) => p.id.startsWith('fluid-lending-') || !p.marketAddress ? shares(c, p, a) : [supply([`fluid:${c}:${low(p.marketAddress)}`], a.supplied), borrow([`fluid:${c}:${low(p.marketAddress)}`], a.borrowed)],
  compound: (c, p, a) => !p.marketAddress ? [] : [...(a.collateral ? [] : shares(c, p, a)), borrow(p.assets.filter(x => x.collateral && x.supplied > 0).map(x => `compound:${c}:${low(p.marketAddress!)}:${low(x.address)}`), a.borrowed)],
  'curve-llamalend': shares, ethena: shares, sky: shares, 're-protocol': shares, axis: shares, '3jane': shares,
};
export const readersWithPlaces = Object.keys(placesOf);
/**
 * Pools, and the shares of trading products. A position with a number is named by its pool, a share by its own token: a share in a
 * gauge is another token than the one in the wallet. A numbered position in a farm belongs to the farm, so the owner gets nothing.
 */
export function poolPlaces(chain: number, p: PoolPosition): string[] {
  const tokens = p.tokenId ? [] : [p.id, ...(p.stakedIn ? [] : [p.pool])].filter(v => /^0x[\da-f]{40}$/i.test(v)).map(v => `token:${chain}:${low(v)}`);
  return [...new Set([...tokens, ...(p.stakedIn ? [] : [`pool:${chain}:${low(p.pool)}`]), ...(p.merklPlaces ?? [])])];
}

/** Money of the wallet at one place: part of a lending position, or a coin that it holds. */
interface Holding { chain: number; side: RewardSide; places: string[]; usd: number | null; /** Part of the row's balance (0 to 1). */ part: number; asset?: Asset; token?: WalletToken; pool?: PoolPosition; position?: Position; protocol?: ProtocolResult }
const price = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
export function walletHoldings(portfolio: Portfolio): Holding[] {
  const own = networkNames[portfolioNetwork(portfolio.chain)], out: Holding[] = [];
  for (const protocol of portfolio.protocols) {
    if (!['ok', 'partial'].includes(protocol.status)) continue;
    const chain = chainNumbers[protocol.chain ?? own], places = placesOf[protocol.id]; if (!places) continue;
    for (const position of protocol.positions) for (const asset of position.assets) for (const x of places(chain, position, asset)) {
      const all = x.side === 'supply' ? asset.supplied : asset.borrowed;
      if (!(x.amount > 0) || !(all > 0) || !x.places.length) continue;
      out.push({ chain, side: x.side, places: x.places, usd: price(asset.priceUsd) ? x.amount * asset.priceUsd : null, part: Math.min(1, x.amount / all), asset, position, protocol });
    }
  }
  for (const r of allPools(portfolio)) for (const pool of r.positions) {
    if (!(Number(pool.liquidity) > 0) && !(pool.liquidityUsd! > 0)) continue;
    out.push({ chain: chainNumbers[r.chain], side: 'supply', places: poolPlaces(chainNumbers[r.chain], pool).map(p => `${p}|supply`), usd: pool.liquidityUsd, part: 1, pool });
  }
  for (const wallet of portfolio.wallets ?? []) for (const token of wallet.tokens) {
    // The value of an excluded coin is counted at its protocol, or it is spam.
    if (token.excludedReason || !(token.balance !== null && token.balance > 0) || !/^0x[\da-f]{40}$/i.test(token.address)) continue;
    const chain = chainNumbers[wallet.chain];
    out.push({ chain, side: 'supply', places: [`token:${chain}:${low(token.address)}|supply`], usd: token.valueUsd, part: 1, token });
  }
  return out;
}
/** The programmes at the wallet's places, without the long lists that belong to other wallets and places. */
export function pickProgrammes(portfolio: Portfolio, at: (place: string) => MerklProgramme[]): MerklProgramme[] {
  const places = new Set(walletHoldings(portfolio).flatMap(h => h.places)), found = new Map<string, MerklProgramme>(), wallet = low(portfolio.address);
  for (const place of places) for (const p of at(place)) if (!found.has(p.id)) found.set(p.id, { ...p, places: p.places.filter(x => places.has(x)), excludedWallets: p.excludedWallets.includes(wallet) ? [wallet] : [] });
  return [...found.values()];
}

/** One line of the table under Merkl rewards. */
export interface MerklLine {
  id: string; name: string; url?: string; chain: ChainName | null; side: string; apr: number | null; endsAt?: string;
  /** Positions and coins whose rate includes it. None: `reason` says why. */
  positions: number; reason?: string;
  /** On Merkl's own list for this wallet, but at no place that DeFiMon read. */
  elsewhere?: true;
}
export interface MerklMatchResult { portfolio: Portfolio; matches: { id: string; positions: number }[]; unapplied: { id: string; name: string; reason: string }[]; lines: MerklLine[] }
const NOTE = 'What Merkl pays on top of the interest. It is paid separately, and it can change or end.';
const day = (at: string) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const least: number = settings.merkl.leastSharedUsd;

/** What one programme pays this wallet, or why it pays nothing that can be counted. */
function judge(p: MerklProgramme, holdings: Holding[], portfolio: Portfolio, own: Set<string> | null): { at: Holding[]; rate: number; listed: number } | { reason: string } {
  const has = (h: Holding, places: string[]) => h.places.some(x => places.includes(x));
  const at = holdings.filter(h => has(h, p.places));
  if (p.excludedWallets.includes(low(portfolio.address))) return { reason: 'Merkl leaves this wallet out.' };
  if (p.access === 'unknown') return { reason: `Possible reward, not counted. ${p.why ?? 'DeFiMon can’t tell who gets it'}.` };
  if (p.access === 'some' && !own?.has(p.opportunity)) return { reason: `${p.why ?? 'Only for some wallets'}. ${own ? 'Merkl does not list it for this wallet.' : 'Merkl’s list for this wallet could not be read.'}` };
  // Conditions about the rest of the wallet need the lender to be read completely.
  if ((p.netOf.length || p.noDebtIn.length || p.health) && at.some(h => h.protocol && (h.protocol.status !== 'ok' || h.protocol.balanceDiscoveryComplete === false))) return { reason: 'This lender was not read completely, so its conditions can’t be checked.' };
  if (holdings.some(h => has(h, p.noDebtIn))) return { reason: 'It pays nothing while this wallet borrows certain coins in this market.' };
  for (const rule of p.health ?? []) {
    const loans = holdings.filter(h => h.chain === p.chainId && h.side === 'borrow' && h.position?.marketAddress && low(h.position.marketAddress) === rule.at);
    if (!loans.length) return { reason: `It needs a loan with a health factor of ${rule.most} or less.` };
    const health = loans[0].position!.healthFactor;
    if (health === null || !Number.isFinite(health)) return { reason: 'It depends on the health factor, which is not known.' };
    if (health > rule.most) return { reason: `It needs a health factor of ${rule.most} or less.` };
  }
  let factor = 1;
  const gross = at.reduce((sum, h) => sum + (h.usd ?? 0), 0);
  if (p.netOf.length) {
    const offset = holdings.filter(h => has(h, p.netOf));
    if ([...at, ...offset].some(h => h.usd === null)) return { reason: 'A price is missing, so the part that earns it is not known.' };
    factor = gross > 0 ? Math.max(0, gross - offset.reduce((sum, h) => sum + h.usd!, 0)) / gross : 0;
  }
  // Merkl's own total can be some hours older than this wallet's deposit, and can never be smaller than it.
  const shared = Math.max(p.sharedUsd, gross * factor), listed = rateWith(p, shared - p.sharedUsd);
  if (listed === null || shared < least) return { reason: 'Too little money shares it to state a rate.' };
  return { at, listed, rate: listed * factor };
}
/**
 * A pool programme divides its reward by fees earned and by the amount of each coin. So one position gets
 * fee weight × its part of the active liquidity + coin weights × its part of the money (Merkl's own total).
 */
function poolRate(p: MerklProgramme, pool: PoolPosition): { rate: number } | { reason: string } {
  const w = p.pool!, value = pool.liquidityUsd;
  if (pool.inRange === false && !w.outOfRange) return { reason: 'This position is out of range, so it earns nothing now.' };
  if (!price(value)) return { reason: 'A coin of this pool has no price, so the rate is not known.' };
  const active = Number(pool.activeLiquidity), mine = Number(pool.liquidity);
  if (w.fees > 0 && pool.inRange !== false && !(active > 0 && mine >= 0)) return { reason: 'The pool did not say how much liquidity is active, so the rate is not known.' };
  const fees = w.fees > 0 && pool.inRange !== false ? Math.min(1, mine / active) : 0;
  return { rate: (w.fees * fees + (w.token0 + w.token1) * value / Math.max(p.sharedUsd, value)) * p.dailyUsd * 365 / value };
}
const farApart: number = settings.merkl.poolPaidFarApart;
/** Did the programme run on all of this day? Only then its amount can be compared. */
const paidFor = (p: MerklProgramme, day: string) => !!p.startsAt && Date.parse(p.startsAt) <= Date.parse(`${day}T00:00:00Z`);
function addTo(row: Asset | WalletToken, side: RewardSide, component: MerklAprQuote['components'][number]) {
  const key = side === 'supply' ? 'merklSupplyRate' : 'merklBorrowRate', target = row as Asset, components = [...(target[key]?.components ?? []), component];
  target[key] = { apr: components.reduce((sum, c) => sum + c.appliedApr, 0), estimated: true, note: NOTE, components };
}
/**
 * Gives every pool position its rewards. Where Merkl paid far more or less on the last full day than the estimate says, that amount
 * is used: in pools whose owners move their ranges often, one reading of the liquidity says little. Returns the rate of each programme.
 */
function addPoolRewards(found: { p: MerklProgramme; pool: PoolPosition; rate: number; average: number }[], holdings: Holding[], paid: NonNullable<WalletMerkl['paid']>): Map<string, number> {
  const parts = new Map<PoolPosition, PoolMerkl['parts']>(), days = new Map<PoolPosition, NonNullable<PoolMerkl['paid']>>(), own = new Map<string, { usd: number; earns: number }>();
  for (const opportunity of new Set(found.map(x => x.p.opportunity))) {
    const list = found.filter(x => x.p.opportunity === opportunity), day = paid.find(x => x.opportunity === opportunity && list.every(({ p }) => p.pool && paidFor(p, x.day))), estimate = list.reduce((sum, x) => sum + x.rate * (x.pool.liquidityUsd ?? 0) / 365, 0);
    // A position that is out of range now can have earned yesterday, so more was paid than the others explain.
    const left = holdings.some(h => h.pool?.inRange === false && list.some(x => x.p.places.some(place => h.places.includes(place))));
    const times = day && day.usd > 0 && estimate > 0 ? day.usd / estimate : 1, use = times < 1 / farApart || times > farApart && !left ? times : 1;
    for (const { p, pool, rate, average } of list) {
      const apr = rate * use, usd = pool.liquidityUsd ?? 0, before = own.get(p.id);
      parts.set(pool, [...(parts.get(pool) ?? []), { id: p.id, name: p.name, url: p.url, endsAt: p.endsAt, apr, basis: !p.pool ? 'share' : use === 1 ? 'estimate' : 'paid', averageApr: average }]);
      if (p.pool) own.set(p.id, { usd: (before?.usd ?? 0) + usd, earns: (before?.earns ?? 0) + usd * apr });
    }
    if (day) for (const pool of new Set(list.map(x => x.pool))) days.set(pool, { day: day.day, usd: (days.get(pool)?.usd ?? 0) + day.usd });
  }
  for (const [pool, list] of parts) {
    const apr = list.reduce((sum, x) => sum + x.apr, 0);
    pool.merkl = { apr, monthlyUsd: price(pool.liquidityUsd) ? pool.liquidityUsd * apr / 12 : null, parts: list, ...(days.has(pool) ? { paid: days.get(pool)! } : {}) };
  }
  return new Map([...own].filter(([, x]) => x.usd > 0).map(([id, x]) => [id, x.earns / x.usd]));
}
/** Adds every reward that the wallet earns to the rates of its positions and coins. Applying it again changes nothing. */
export function applyWalletMerkl(original: Portfolio & { merkl: WalletMerkl }, rewards: MerklRewards | null, now = Date.now()): MerklMatchResult {
  const portfolio = structuredClone(original), programmes = portfolio.merkl.programmes.filter(p => Date.parse(p.endsAt) > now);
  for (const a of portfolio.protocols.flatMap(p => p.positions.flatMap(p => p.assets))) { delete a.merklSupplyRate; delete a.merklBorrowRate; }
  for (const t of (portfolio.wallets ?? []).flatMap(w => w.tokens)) delete t.merklSupplyRate;
  for (const p of allPools(portfolio).flatMap(r => r.positions)) { delete p.merkl; delete p.merklNote; }
  const mine = rewards && low(rewards.address) === low(portfolio.address) && rewards.aprStatus !== 'error' ? rewards.opportunities ?? null : null, own = mine && new Set(mine.map(o => o.id));
  const holdings = walletHoldings(portfolio), judged = new Map(programmes.map(p => [p.id, judge(p, holdings, portfolio, own)]));
  const counted = new Map<string, Set<unknown>>(), pooled: { p: MerklProgramme; pool: PoolPosition; rate: number; average: number }[] = [], still = new Map<string, string>();
  for (const h of holdings) {
    const here = programmes.filter(p => p.places.some(x => h.places.includes(x)) && 'at' in judged.get(p.id)!);
    for (const p of countOnce(here)) {
      if (h.pool) {
        const average = (judged.get(p.id) as { rate: number }).rate, own = p.pool ? poolRate(p, h.pool) : { rate: average };
        if ('reason' in own) { still.set(p.id, own.reason); h.pool.merklNote = own.reason; continue; }
        pooled.push({ p, pool: h.pool, rate: own.rate, average });
        counted.set(p.id, (counted.get(p.id) ?? new Set()).add(h.pool));
        continue;
      }
      const j = judged.get(p.id) as { rate: number; listed: number };
      const cut = j.listed > 0 && j.rate < j.listed * .9999 ? ` It pays only for the part above other balances of this wallet: ${(j.rate / j.listed * 100).toFixed(2)}%.` : '';
      addTo(h.asset ?? h.token!, h.side, { id: p.id, name: p.name, listedApr: j.listed, appliedApr: j.rate * h.part, note: `Until ${day(p.endsAt)}, unless it is renewed.${cut}`, url: p.url, endsAt: p.endsAt });
      counted.set(p.id, (counted.get(p.id) ?? new Set()).add(h.position ?? h.token));
    }
  }
  const ownRate = addPoolRewards(pooled, holdings, portfolio.merkl.paid ?? []);
  const lines: MerklLine[] = [], seen = new Set<string>();
  for (const p of programmes) {
    seen.add(p.opportunity); p.aboveOpportunities.forEach(id => seen.add(id));
    const j = judged.get(p.id)!, positions = counted.get(p.id)?.size ?? 0;
    // The same money shown at a second level is no line of its own.
    const reason = 'at' in j ? positions ? undefined : still.get(p.id) : j.reason;
    if ('at' in j && !positions && !reason) continue;
    lines.push({ id: p.opportunity, name: p.name, url: p.url, chain: chainOfNumber(p.chainId), side: p.places[0]?.endsWith('|borrow') ? 'Borrow' : /:collateral\|/.test(p.places[0] ?? '') ? 'Collateral' : 'Supply', apr: ownRate.get(p.id) ?? ('at' in j ? j.listed : p.apr), endsAt: p.endsAt, positions, ...(reason ? { reason } : {}) });
  }
  for (const o of mine ?? []) if (!seen.has(o.id)) lines.push({ id: o.id, name: o.name, url: `https://app.merkl.xyz/opportunities/${encodeURIComponent(o.id)}`, chain: chainOfNumber(o.chainId), side: o.action === 'BORROW' ? 'Borrow' : 'Supply', apr: o.apr, positions: 0, elsewhere: true, reason: 'Earning at a place DeFiMon does not read, or in a position that was not found.' });
  lines.sort((a, b) => Number(b.positions > 0) - Number(a.positions > 0));
  return { portfolio, lines, matches: lines.filter(l => l.positions).map(l => ({ id: l.id, positions: l.positions })), unapplied: lines.filter(l => !l.positions).map(l => ({ id: l.id, name: l.name, reason: l.reason! })) };
}
/** Networks whose rewards are not known now, for a message beside the rates. */
export const merklUnknownOn = (portfolio: Pick<Portfolio, 'merkl'> | null | undefined): ChainName[] => (portfolio?.merkl?.networks ?? []).filter(n => n.status === 'missing').map(n => n.chain);
