import { riskLimits } from '../src/app-config.js';
import { coinFacts, peggedTo } from '../src/losses.js';
import { networkNames } from '../src/networks.js';
import { neededHealth, pledged, raisedByDate, raisedRisk, raisedText, riskOutlook, usualBands, type PastCoin } from '../src/risk-outlook.js';
import type { Asset, NetworkId, Position, ProtocolResult } from '../src/types.js';
import { networks } from './networks.js';
import { withPeggedBands } from './risk.js';
import { llamaCoin } from './tx-history/prices.js';
/**
 * Past daily prices of the coins in a wallet's loans, from DefiLlama, for the question "how often would prices have closed this loan?"
 * (src/risk-outlook.ts). The questions name coins, never a wallet. One answer serves everybody for a day.
 */
const DAY = 86_400_000, YEAR = 365, MOST_KEPT = 200, RETRY_MS = 60_000;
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
export function priceSource(asset: Pick<Asset, 'address' | 'symbol'>, network: NetworkId): string | null {
  const chain = networkNames[network], native = /^0xe{40}$/i.test(asset.address), facts = coinFacts(chain, asset.address, asset.symbol);
  if (facts.moves === 'BTC') return 'coingecko:bitcoin'; if (facts.moves === 'ETH') return 'coingecko:ethereum';
  if (facts.moves === 'stable' && (peggedTo(chain, asset.address) ?? 'USD') === 'USD') return null;
  return llamaCoin(network, native ? networks[network].wrappedNative : asset.address);
}
const labelled = ['lower', 'watch', 'high'];
async function withFacts(read: Position, network: NetworkId, past: PastPrices): Promise<Position> {
  if (read.healthFactor === null || !(read.healthFactor > 1) || !labelled.includes(read.risk)) return read;
  /** Null when the prices of one of these coins are not known. */
  const side = async (weightOf: (a: Asset) => number): Promise<PastCoin[] | null> => {
    const coins = await Promise.all(read.assets.filter(a => weightOf(a) > 0).map(async a => {
      const source = priceSource(a, network);
      return { source, weight: weightOf(a), prices: source === null ? null : await past(source) };
    }));
    return coins.length && coins.every(c => c.source === null || c.prices?.size) ? coins.map(({ weight, prices }) => ({ weight, prices })) : null;
  };
  // No price closes a loan with a limit for its debt. Pegged coins follow the same price, so these prices can't tell them apart. A break of one of them is a danger of its own (rule 27).
  const [collateral, debt] = read.riskBands === 'pegged' || read.debtLimit ? [null, null] : await Promise.all([side(a => pledged(a) * (a.priceUsd ?? 0) * (a.liquidationThreshold ?? 1)), side(a => a.borrowed * (a.priceUsd ?? 0))]);
  const needed = collateral && debt ? neededHealth(collateral, debt) : [];
  // Staked BNB, HYPE and AVAX swing further from their coin than staked ETH does. The pegged bands count only where past prices can make them stricter.
  const p = read.pegFamily && !read.riskBands && needed.length >= riskLimits.leastPastDays ? withPeggedBands(read, `The coins of this loan all follow ${read.pegFamily}`) : read;
  const found = riskOutlook(p, needed) ?? (p.term ? { limits: usualBands(p) } : null);
  if (!found) return p;
  const risk = raisedByDate({ ...p, risk: raisedRisk(p.risk, p.healthFactor!, found.limits) });
  if (risk === p.risk) return { ...p, riskOutlook: found };
  const raised: Position = { ...p, risk, riskOutlook: { ...found, raisedFrom: p.risk } };
  return { ...raised, notes: [...p.notes, `The risk label is stricter than the health factor alone would make it. ${raisedText(raised)}`] };
}
/** Adds both facts to every loan, and the stricter label where they ask for one. Prices that are late count at the next check. */
export async function withOutlook(protocols: ProtocolResult[], network: NetworkId, past: PastPrices = pastPrices, limitMs = riskLimits.pastSeconds * 1000): Promise<ProtocolResult[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>(done => { timer = setTimeout(done, limitMs, null); }), inTime: PastPrices = coin => Promise.race([past(coin), late]);
  try {
    return await Promise.all(protocols.map(async protocol => ({ ...protocol, positions: await Promise.all(protocol.positions.map(p => withFacts(p, network, inTime))) })));
  } finally { clearTimeout(timer); }
}
