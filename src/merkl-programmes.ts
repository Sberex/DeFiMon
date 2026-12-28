/**
 * Merkl programmes and the places they pay for (docs/rewards/merkl-rewards-specification.md).
 *
 * A place is `kind:network number:contract or market|side`, always from the addresses a programme or a market uses, never from names.
 * The server translates Merkl's list (server/merkl-list.ts); this file finds and prices the matches for a market or a wallet's position.
 */
import type { MarketAlternative } from './market-comparison';
import settings from '../config/config.json' with { type: 'json' };
export type RewardSide = 'supply' | 'borrow';
export interface MerklProgramme {
  /** Merkl's number of this campaign, and of the page where people find it. */
  id: string; opportunity: string; name: string; url: string; chainId: number;
  /** `open` pays everybody who meets the conditions. `some` pays only certain wallets. `unknown` is a kind DeFiMon can't judge. */
  access: 'open' | 'some' | 'unknown'; why?: string;
  /** Where money earns this reward. */
  places: string[];
  /** Balances that are subtracted first: a programme for lending less borrowing. */
  netOf: string[];
  /** Dollars per day × 365 ÷ dollars that share them: what Merkl pays, without the lender's own interest. Null while nobody shares it. */
  apr: number | null;
  dailyUsd: number; sharedUsd: number;
  /** The rate does not fall when more people join. */
  steady: boolean;
  endsAt: string;
  /** Missing in checks saved on 25 December 2026. */
  startsAt?: string;
  /** Programmes above this one that show the same money again, such as an Aave Hub above its Spoke. */
  above: string[];
  /** Their numbers on Merkl's own list for a wallet. */
  aboveOpportunities: string[];
  /** Needs a loan, and a health factor at or below `most`, in the lending market `at`. */
  health?: { at: string; most: number }[];
  /** Pays nothing when one of these is borrowed. */
  noDebtIn: string[];
  excludedWallets: string[];
  /** Pools: how the reward is divided between fees and the two coins (parts of 1). */
  pool?: { fees: number; token0: number; token1: number; outOfRange: boolean };
}
export const rewardSide = (place: string): RewardSide => place.endsWith('|borrow') ? 'borrow' : 'supply';
/** Merkl shows the same money at two levels. Only the lowest programme that matches is counted. */
export function countOnce<T extends Pick<MerklProgramme, 'id' | 'above'>>(found: T[]): T[] {
  const above = new Set(found.flatMap(p => p.above));
  return found.filter(p => !above.has(p.id));
}
/** What the reward pays once this many more dollars share it. */
export function rateWith(programme: Pick<MerklProgramme, 'apr' | 'steady' | 'dailyUsd' | 'sharedUsd'>, addedUsd: number): number | null {
  if (programme.steady || !(addedUsd > 0)) return programme.apr;
  return programme.dailyUsd * 365 / (programme.sharedUsd + addedUsd);
}

type Market = Pick<MarketAlternative, 'protocol' | 'network' | 'market' | 'route' | 'marketTokens' | 'collateralVault'>;
const low = (v: string) => v.toLowerCase(), isMarketId = (v: string) => /^0x[\da-f]{64}$/i.test(v);
type Pair = { supplied?: string; borrowed?: string };
/** One entry for every lender that DeFiMon searches. A lender without an entry fails a test, so its rewards can't be forgotten. */
const placesOf: Record<string, (chain: number, m: Market, pair: Pair) => string[]> = (() => {
  const aave3 = (c: number, m: Market, { supplied, borrowed }: Pair) => [...(supplied ? [`aave3:${c}:${low(m.market)}:${supplied}|supply`] : []), ...(borrowed ? [`aave3:${c}:${low(m.market)}:${borrowed}|borrow`] : [])];
  // Morpho, and the lenders built on it: an isolated market has a long number, a vault has an address.
  const morpho = (c: number, m: Market, { borrowed }: Pair) => !isMarketId(m.market) ? [`token:${c}:${low(m.market)}|supply`]
    : borrowed ? [`morpho:${c}:${low(m.market)}:collateral|supply`, `morpho:${c}:${low(m.market)}:debt|borrow`] : [`morpho:${c}:${low(m.market)}:loan|supply`];
  /** Some programmes pay for lending a coin in any market of Morpho itself. */
  const anywhere = (c: number, m: Market, { supplied, borrowed }: Pair) => isMarketId(m.market) && supplied && !borrowed ? [`morpho:${c}:any:${supplied}:loan|supply`] : [];
  /** Lenders with Compound v2's code: the route starts with the market that the coin is lent to, and whoever lends holds its token. */
  const ctoken = (c: number, m: Market) => m.route ? [`token:${c}:${low(m.route.split(':')[0]!)}|supply`] : [];
  const share = (c: number, m: Market) => [`token:${c}:${low(m.market)}|supply`];
  return {
    'Aave v3': aave3, 'Aave Horizon': aave3, HyperLend: aave3, Venus: ctoken, BENQI: ctoken, 'Compound v2': ctoken, 'Flux Finance': ctoken, Moonwell: ctoken,
    'Aave v4': (c, m) => {
      const route = m.route?.match(/^(0x[\da-f]{40})\/(\d+)(?::(0x[\da-f]{40})\/(\d+))?/i);
      const at = (hub: string, asset: string, side: RewardSide) => [`aave4-hub:${c}:${low(hub)}:${asset}|${side}`, `aave4-spoke:${c}:${low(m.market)}:${low(hub)}:${asset}|${side}`];
      return !route ? share(c, m) : [...at(route[1], route[2], 'supply'), ...(route[3] ? at(route[3], route[4], 'borrow') : [])];
    },
    Morpho: (c, m, pair) => [...morpho(c, m, pair), ...anywhere(c, m, pair)], Spark: morpho, 'Lista DAO': morpho, 'Lido Lend': morpho, 'Curve LlamaLend': share,
    Fluid: (c, m, { borrowed }) => borrowed ? [`fluid:${c}:${low(m.market)}|supply`, `fluid:${c}:${low(m.market)}|borrow`] : [`token:${c}:${low(m.market)}|supply`],
    Euler: (c, m, { borrowed }) => {
      const vault = low(borrowed ? m.collateralVault?.address ?? m.market : m.market);
      return [`euler:${c}:${vault}|supply`, `token:${c}:${vault}|supply`, ...(borrowed ? [`euler:${c}:${low(m.market)}|borrow`] : [])];
    },
    Compound: (c, m, { supplied, borrowed }) => borrowed ? [`compound:${c}:${low(m.market)}:${supplied}|borrow`] : share(c, m),
  };
})();
export const lendersWithPlaces = Object.keys(placesOf);
/** The places that a deposit, or a loan against its collateral, takes in this market. Null for a lender without an entry above. */
export function marketPlaces(chain: number, m: Market, pair: Pair): string[] | null {
  return placesOf[m.protocol]?.(chain, m, { supplied: pair.supplied?.toLowerCase(), borrowed: pair.borrowed?.toLowerCase() }) ?? null;
}

export interface MarketReward {
  id: string; name: string; side: RewardSide; apr: number; url: string; note: string; endAt: string;
  /** Needs a loan with a health factor at or below this. */
  maximumHealthFactor?: number;
  dailyUsd?: number; sharedUsd?: number; steady?: boolean;
}
/** A reward beside the rate: only certain wallets get it, or DeFiMon can't tell who does. */
export interface OtherReward { name: string; url: string; side: RewardSide; apr: number | null; access: 'some' | 'unknown'; why: string }
const leastSharedUsd: number = settings.merkl.leastSharedUsd;
/** The rewards of one market for a wallet with nothing else: `open` ones count in the rate, `others` are only shown. */
export function marketRewards(chain: number, m: Market, pair: Pair, at: (place: string) => MerklProgramme[]): { open: MarketReward[]; others: OtherReward[] } {
  const places = marketPlaces(chain, m, pair) ?? [], own = new Set(places);
  const found = new Map<MerklProgramme, RewardSide>();
  for (const place of places) for (const p of at(place)) if (!found.has(p)) found.set(p, rewardSide(place));
  const fits = [...found.keys()].filter(p => !p.netOf.some(k => own.has(k)) && !p.noDebtIn.some(k => own.has(k)) && (!p.health || !!pair.borrowed && p.health.every(h => h.at === low(m.market))));
  const open = countOnce(fits.filter(p => p.access === 'open' && p.apr !== null && p.apr > 0 && p.sharedUsd >= leastSharedUsd));
  const others = countOnce(fits.filter(p => p.access !== 'open'));
  return {
    open: open.map(p => {
      const most = p.health ? Math.min(...p.health.map(h => h.most)) : undefined;
      return { id: p.id, name: p.name, side: found.get(p)!, apr: p.apr!, url: p.url, endAt: p.endsAt, dailyUsd: p.dailyUsd, sharedUsd: p.sharedUsd, steady: p.steady, ...(most === undefined ? {} : { maximumHealthFactor: most }),
        note: `What Merkl pays on top of the lender's own interest.${most === undefined ? '' : ` Needs a loan and a health factor of ${most} or less.`}${p.netOf.length ? ' Other balances of the wallet can reduce it.' : ''}${p.noDebtIn.length ? ' Borrowing certain coins elsewhere in this market ends it.' : ''} It is paid separately and can change.` };
    }),
    others: others.map(p => ({ name: p.name, url: p.url, side: found.get(p)!, apr: p.access === 'some' ? p.apr : null, access: p.access as 'some' | 'unknown', why: p.why ?? '' })),
  };
}
