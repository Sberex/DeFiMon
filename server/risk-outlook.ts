import { riskLimits, type RiskBands } from '../src/app-config.js';
import { coinFacts, peggedTo } from '../src/losses.js';
import { networkNames } from '../src/networks.js';
import { limitsOf, neededHealth, pledged, raisedByDate, raisedRisk, raisedText, riskOutlook, usualBands, type PastCoin } from '../src/risk-outlook.js';
import type { Asset, NetworkId, Position, ProtocolResult } from '../src/types.js';
import { networks } from './networks.js';
import { applyPeggedRisk, riskLevel, withPeggedBands } from './risk.js';
import { evmChains } from './token-registry.js';
import { llamaCoin } from './tx-history/prices.js';
/**
 * Past daily prices of the coins in a wallet's loans, from DefiLlama, for the question "how often would prices have closed this loan?"
 * (src/risk-outlook.ts). The questions name coins, never a wallet. One answer serves everybody for a day.
 */
const DAY = 86_400_000, YEAR = 365, MOST_KEPT = 300, RETRY_MS = 60_000;
/** DefiLlama answers at most 500 prices at once, so each year of a coin is a question of its own. */
const chart = (coin: string, from: number) => `https://coins.llama.fi/chart/${coin}?start=${Math.floor(from / 1000)}&span=${YEAR + 1}&period=1d&searchWidth=12h`;
export type PastPrices = (coin: string) => Promise<ReadonlyMap<number, number> | null>;
export function createPastPrices(fetcher: typeof fetch = fetch, now: () => number = Date.now): PastPrices {
  type Prices = ReadonlyMap<number, number> | null;
  const saved = new Map<string, { until: number; prices: Promise<Prices> }>();
  const load = async (coin: string): Promise<Prices> => {
    const years = Math.ceil(riskLimits.pastDays / YEAR), found = new Map<number, number>();
    const parts = await Promise.all(Array.from({ length: years }, async (_, i) => {
      const response = await fetcher(chart(coin, now() - (years - i) * YEAR * DAY), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error('Past prices are not available');
      const answer = await response.json() as { coins?: Record<string, { prices?: { timestamp: number; price: number }[] }> };
      return answer.coins?.[coin]?.prices ?? [];
    }));
    for (const { timestamp, price } of parts.flat()) if (Number.isFinite(timestamp) && price > 0) found.set(Math.round(timestamp * 1000 / DAY), price);
    return found;
  };
  return coin => {
    const old = saved.get(coin);
    if (old && old.until > now()) return old.prices;
    const entry = { until: now() + DAY, prices: load(coin).catch((): Prices => { entry.until = now() + RETRY_MS; return null; }) };
    if (saved.size >= MOST_KEPT) saved.delete(saved.keys().next().value!);
    saved.set(coin, entry); return entry.prices;
  };
}
export const pastPrices = createPastPrices();

/** Whose prices a coin follows: null for one that stays with the dollar. Coins that stand for BTC or ETH follow those. */
export function priceSource(asset: Coin, network: NetworkId): string | null {
  const chain = networkNames[network], native = /^0xe{40}$/i.test(asset.address), facts = coinFacts(chain, asset.address, asset.symbol);
  if (facts.moves === 'BTC') return 'coingecko:bitcoin'; if (facts.moves === 'ETH') return 'coingecko:ethereum';
  if (facts.moves === 'stable' && (peggedTo(chain, asset.address) ?? 'USD') === 'USD') return null;
  return llamaCoin(network, native ? networks[network].wrappedNative : asset.address);
}
type Coin = Pick<Asset, 'address' | 'symbol' | 'pendleReference'>;
const networkOf = new Map(Object.entries(evmChains).map(([network, chain]) => [chain.chainId, network as NetworkId] as const));
/** The past prices of a dollar coin that has not stayed with the dollar: it lost `dollarMovesPercent` or more in 1 of 100 past weeks. A Pendle part moves like the coin it is made of. Null for a steady coin, one backed by cash, or one without enough prices. */
async function movingDollar(asset: Coin, network: NetworkId, past: PastPrices): Promise<ReadonlyMap<number, number> | null> {
  if (coinFacts(networkNames[network], asset.address, asset.symbol).backing === 'cash') return null;
  const inside = asset.pendleReference?.underlyingAsset, at = inside ? networkOf.get(inside.chainId) : network; if (!at) return null;
  const prices = await past(llamaCoin(at, inside?.address ?? asset.address)); if (!prices) return null;
  const falls = neededHealth([{ weight: 1, prices }], [{ weight: 1, prices: null }]);
  return falls.length >= riskLimits.leastPastDays && falls[Math.ceil(falls.length / 100) - 1]! >= 1 / (1 - riskLimits.dollarMovesPercent / 100) ? prices : null;
}
const labelled = ['lower', 'watch', 'high'];
async function withFacts(read: Position, network: NetworkId, past: PastPrices): Promise<Position> {
  if (read.healthFactor === null || !(read.healthFactor > 1) || !labelled.includes(read.risk)) return read;
  /** Null when the prices of one of these coins are not known. */
  const side = async (weightOf: (a: Asset) => number): Promise<PastCoin[] | null> => {
    const coins = await Promise.all(read.assets.filter(a => weightOf(a) > 0).map(async a => {
      const source = priceSource(a, network);
      return { source, weight: weightOf(a), prices: source === null ? await movingDollar(a, network, past) : await past(source) };
    }));
    return coins.length && coins.every(c => c.source === null || c.prices?.size) ? coins.map(({ weight, prices }) => ({ weight, prices })) : null;
  };
  // No price closes a loan with a limit for its debt. Coins that are pegged to ETH, BTC or a currency follow the same price, so these prices can't tell them apart. A break of one of them is a danger of its own (rule 27). Only dollar coins that have moved before are looked at.
  const [collateral, debt] = read.riskBands === 'pegged' && read.pegFamily !== 'USD' || read.debtLimit ? [null, null] : await Promise.all([side(a => pledged(a) * (a.priceUsd ?? 0) * (a.liquidationThreshold ?? 1)), side(a => a.borrowed * (a.priceUsd ?? 0))]);
  const needed = collateral && debt ? neededHealth(collateral, debt) : [];
  // Staked BNB, HYPE and the like swing further from their coin than staked ETH does. The pegged bands count only where past prices can make them stricter.
  const p = read.pegFamily && !read.riskBands && needed.length >= riskLimits.leastPastDays ? withPeggedBands(read, followText(read.pegFamily)) : read;
  const found = riskOutlook(p, needed) ?? (p.term ? { limits: usualBands(p) } : null);
  if (!found) return p;
  const risk = raisedByDate({ ...p, risk: raisedRisk(p.risk, p.healthFactor!, found.limits) });
  if (risk === p.risk) return { ...p, riskOutlook: found };
  return raisedNote({ ...p, risk, riskOutlook: { ...found, raisedFrom: p.risk } });
}
const followText = (coin: string) => `The coins of this loan all follow ${coin}`;
const raisedNote = (p: Position): Position => p.riskOutlook?.raisedFrom ? { ...p, notes: [...p.notes, `The risk label is stricter than the health factor alone would make it. ${raisedText(p)}`] } : p;
/** Adds both facts to every loan, and the stricter label where they ask for one. Prices that are late count at the next check. */
export async function withOutlook(protocols: ProtocolResult[], network: NetworkId, past: PastPrices = pastPrices, limitMs = riskLimits.pastSeconds * 1000): Promise<ProtocolResult[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>(done => { timer = setTimeout(done, limitMs, null); }), inTime: PastPrices = coin => Promise.race([past(coin), late]);
  try {
    return await Promise.all(protocols.map(async protocol => ({ ...protocol, positions: await Promise.all(protocol.positions.map(p => withFacts(p, network, inTime))) })));
  } finally { clearTimeout(timer); }
}
/** A saved loan with today's risk limits: its label, health factor and past prices are those of the day it was saved, the limits may have changed since. */
export function relabelled(saved: Position, network: NetworkId): Position {
  if (saved.healthFactor === null || !(saved.healthFactor > 1) || !labelled.includes(saved.risk) || saved.closableAnyTime || saved.debtLimit || saved.term) return saved;
  // Saved before the coin inside a Pendle token was kept: what the loan follows is not known.
  if (saved.assets.some(a => a.pendleReference && !a.pendleReference.underlyingAsset)) return saved;
  const { riskBands, pegFamily, riskOutlook: old, ...rest } = saved;
  let p: Position = applyPeggedRisk({ ...rest, risk: riskLevel(1, saved.healthFactor), notes: saved.notes.filter(note => !/risk levels apply: health factor 1 or below|^The risk label is stricter/.test(note)) }, network);
  if (p.pegFamily && !p.riskBands && riskBands === 'pegged') p = withPeggedBands(p, followText(p.pegFamily));
  const fresh = riskOutlook(p, []), usual = usualBands(p), bands = fresh?.limits ?? usual, past = old?.past?.limits, limits = { highBelow: Math.max(bands.highBelow, past?.highBelow ?? 1), watchBelow: Math.max(bands.watchBelow, past?.watchBelow ?? 1) };
  const same = (a: RiskBands, b: RiskBands) => a.highBelow === b.highBelow && a.watchBelow === b.watchBelow, risk = raisedRisk(p.risk, saved.healthFactor, limits);
  if (risk === saved.risk && p.riskBands === riskBands && p.pegFamily === pegFamily && same(limits, limitsOf(saved))) return saved;
  if (old || !same(limits, usual)) p = { ...p, riskOutlook: { ...fresh, ...(old?.past ? { past: old.past } : {}), limits, ...(risk === p.risk ? {} : { raisedFrom: p.risk }) } };
  return raisedNote({ ...p, risk });
}
