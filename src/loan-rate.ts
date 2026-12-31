import config from '../config/config.json' with { type: 'json' };
import { loanRates as settings } from './app-config.js';
import type { NetworkId } from './types.js';
/**
 * What a loan costs after it is taken. A pool charges more as more of it is borrowed, so the loan itself raises the rate.
 * One model covers every protocol (docs/lending/interest-rate-models.md). Rates are fractions a year without compounding (0.05 is
 * 5%), amounts are coins, and "use" is the share of the pool that is borrowed.
 */

/** One stretch of the curve: `(a + m·use + b / (c − use)) · e^(k·use)`. */
export interface RateStretch { /** The use where the stretch ends. Left out on the last one, which goes on above 100%. */ to?: number; a: number; m?: number; b?: number; c?: number; k?: number }
/** A curve that rises while use is above `target` and falls while it is below, `speed` a year. `atTarget` is its rate at the target now. */
export interface RateMove {
  target: number; speed: number; atTarget: number; lowest: number; highest: number;
  /** Curvance: only the part of the rate that comes on top above this use moves. What is charged at this use stays. `atTarget`, `lowest` and `highest` are then its multiplier. */
  above?: number;
  /** The speed at a few uses, with straight lines between them. Left out where it goes from `-speed` at 0% through 0 at the target to `speed` at 100%. */
  pace?: readonly (readonly [use: number, speed: number])[];
}
export interface LoanRateModel {
  /** The id of the model in the protocol's description (config/protocols). */
  model: string;
  /** The pool whose use sets the rate. Two markets with the same pool share one rate, so moving a loan between them changes nothing. */
  pool: string;
  /** In whole coins, like `supplied` and like the loan. */
  borrowed: number;
  /** What use is counted against: all that lenders put in. */
  supplied: number;
  /** What the lender charges at this moment, without rewards. Some contracts refresh their rate only when someone uses them, so the curve can be off it. */
  today: number;
  curve: RateStretch[];
  floor?: number; cap?: number;
  /** The lender's own multiplier and surcharge on the pool's rate. */
  factor?: number; surcharge?: number;
  moves?: RateMove;
  /** The curve was drawn through the contract's answers at a few points, because its formula is not known. */
  estimated?: true;
}

/** All Fluid vaults of a network draw a coin from one pool, and all Aave v4 markets of a hub do. The other protocols have one pool for each market. */
export const fluidPool = (network: NetworkId, token: string) => `fluid:${network}:${token}`.toLowerCase();
export const v4Pool = (network: NetworkId, hub: string, assetId: number | string) => `aave4:${network}:${hub}/${assetId}`.toLowerCase();

export const useOf = (borrowed: number, supplied: number) => supplied > 0 ? borrowed / supplied : 0;
const poolUse = (model: LoanRateModel, loan = 0) => useOf(model.borrowed + loan, model.supplied);

/** Straight lines through the points (use, rate); the last line goes on above the last point. */
export function linesThrough(points: readonly (readonly [use: number, rate: number])[]): RateStretch[] {
  const sorted = [...points].sort((x, y) => x[0] - y[0]).filter((p, i, all) => !i || p[0] > all[i - 1]![0]);
  if (sorted.length < 2) return sorted.map(([, rate]) => ({ a: rate }));
  return sorted.slice(1).map(([use, rate], i) => {
    const [from, start] = sorted[i]!, m = (rate - start) / (use - from);
    return { ...(i < sorted.length - 2 ? { to: use } : {}), a: start - m * from, m };
  });
}
/** The moving curve of Morpho and its relatives: a rate at the target, `steepness` times as much at 100% and as little at 0%. */
export const movingCurve = (atTarget: number, target: number, steepness: number): RateStretch[] => linesThrough([[0, atTarget / steepness], [target, atTarget], [1, atTarget * steepness]]);

function onCurve(curve: readonly RateStretch[], use: number): number | null {
  const s = curve.find(x => x.to === undefined || use <= x.to) ?? curve.at(-1);
  if (!s) return null;
  if (s.b && use >= (s.c ?? 0)) return Infinity;
  const rate = (s.a + (s.m ?? 0) * use + (s.b ? s.b / (s.c! - use) : 0)) * (s.k ? Math.exp(s.k * use) : 1);
  return Number.isFinite(rate) ? rate : null;
}
/** The part of the pool's rate at this use that never moves. */
const stillPart = (model: LoanRateModel, use: number) => model.moves?.above === undefined ? 0 : onCurve(model.curve, Math.min(use, model.moves.above)) ?? 0;
/** What the borrower pays at this use. `grown`: how far a moving curve has moved since now (1 is not at all). */
export function rateAtUse(model: LoanRateModel, use: number, grown = 1): number | null {
  if (!Number.isFinite(use) || use < 0) return null;
  const pool = onCurve(model.curve, use), still = stillPart(model, use); if (pool === null) return null;
  const rate = Math.min(model.cap ?? Infinity, Math.max(model.floor ?? -Infinity, still + (pool - still) * grown)) * (model.factor ?? 1) + (model.surcharge ?? 0);
  return Number.isFinite(rate) ? rate : null;
}
/** How far a moving curve has moved after some days at this use. */
export function growthAfter({ target, speed, atTarget, lowest, highest, pace }: RateMove, use: number, days: number): number {
  if (!(atTarget > 0)) return 1;
  const from = use > target ? (use - target) / (1 - target) : (use - target) / target, faster = pace ? onCurve(linesThrough(pace), Math.min(1, use)) ?? 0 : speed * Math.min(1, from);
  // No time and no speed is no change, also when the other one has no end.
  return faster && days ? Math.min(highest, Math.max(lowest, atTarget * Math.exp(faster * days / 365))) / atTarget : 1;
}
/** The rate of a pool that lends all it has, and what it takes over time. Lenders can take nothing out then. */
export interface FullPool {
  /** The rate after so many days of a full pool. Only moving curves change. */
  rateAt(days: number): number;
  /** Interest up to that day: a debt of 1 becomes e to this power. */
  interestTo(days: number): number;
  /** Where the rate ends when the pool stays full for good. */
  highest: number;
}
/** What happens to a loan if its pool fills up today, or null when the curve gives no rate there. `rateNow` as in `rateAfter`. */
export function fullPool(rateNow: number, model: LoanRateModel): FullPool | null {
  const use = Math.max(1, poolUse(model)), { moves, factor = 1, surcharge = 0 } = model, still = stillPart(model, use), extra = surcharge + still * factor + rateNow - model.today;
  const start = rateAtUse(model, use), top = rateAtUse(model, use, moves ? growthAfter(moves, use, Infinity) : 1);
  if (start === null || top === null || !Number.isFinite(rateNow)) return null;
  // The moving part of the pool's own rate, without what the lender adds to it: from `low` it grows by e^(k·t) until it reaches `high`.
  const low = (start - surcharge) / factor - still, high = Math.max(low, (top - surcharge) / factor - still), k = moves && low > 0 && high > low ? moves.speed / 365 : 0, reached = k ? Math.log(high / low) / k : Infinity;
  const at = (days: number) => k ? days >= reached ? high : low * Math.exp(k * days) : low;
  const sum = (days: number) => k ? low / k * (Math.exp(k * Math.min(days, reached)) - 1) + high * Math.max(0, days - reached) : low * days;
  return { rateAt: days => at(days) * factor + extra, interestTo: days => (sum(days) * factor + extra * days) / 365, highest: (k ? high : low) * factor + extra };
}
/**
 * The use after which the rate climbs steeply: the target of a moving curve, or the corner where the line bends up the most.
 * Null for a curve without such a corner.
 */
export function bendOf(model: LoanRateModel): number | null {
  if (model.moves) return model.moves.target;
  const step = 1e-4, slope = (from: number) => ((onCurve(model.curve, from + step) ?? 0) - (onCurve(model.curve, from) ?? 0)) / step;
  let bend: number | null = null, most = 1e-9;
  for (const { to } of model.curve) if (to !== undefined && to < 1) { const rise = slope(to + step) - slope(to - 2 * step); if (rise > most) { most = rise; bend = to; } }
  return bend;
}
/** Coins that can be borrowed before a pool is back at the use where its rate climbs steeply, its target. */
export interface RoomToTarget { target: number; use: number; /** 0 at the target and above it. */ coins: number; /** What the loan costs once they are borrowed. */ aprAtTarget: number | null }
/** Null for a curve without such a corner. */
export function roomToTarget(model: LoanRateModel): RoomToTarget | null {
  const target = bendOf(model); if (target === null) return null;
  const coins = Math.max(0, target * model.supplied - model.borrowed);
  return { target, use: poolUse(model), coins, aprAtTarget: rateAfter(model.today, model, coins) };
}
/** The curve at today's use must give today's rate. A model that doesn't is not used: the rate after the loan is then unknown. */
export function agrees(model: LoanRateModel, rateNow = model.today): boolean {
  const worked = rateAtUse(model, poolUse(model));
  return worked !== null && Number.isFinite(rateNow) && Math.abs(worked - rateNow) <= Math.max(settings.toleranceShare * Math.abs(rateNow), settings.tolerancePoints / 100);
}

/**
 * Today's rate plus the rise that this much more borrowing brings, or null when it can't be known. A loan below zero is
 * a repayment and lowers the rate. `rateNow` can hold more than the lender charges, such as rewards paid to borrowers:
 * that part stays as it is.
 */
export function rateAfter(rateNow: number, model: LoanRateModel | null | undefined, loan: number, days = 0): number | null {
  if (!model || !Number.isFinite(rateNow) || !Number.isFinite(loan) || model.borrowed + loan < -1e-6 * model.borrowed) return null;
  const use = Math.max(0, poolUse(model, loan));
  if (!loan && !days) return rateNow;
  const after = rateAtUse(model, use, days && model.moves ? growthAfter(model.moves, use, days) : 1);
  return after === null ? null : rateNow + after - model.today;
}
/** The largest part of the loan, up to `most`, that costs less than `limit`. The rate only rises with the loan, so there is one such amount. */
export function cheaperPart(rateNow: number, model: LoanRateModel | null | undefined, limit: number, most: number): number | null {
  const cheaper = (loan: number) => { const rate = rateAfter(rateNow, model, loan); return rate === null ? null : rate < limit; };
  if (!(most >= 0)) return null;
  const none = cheaper(0), all = cheaper(most);
  if (none === null) return null;
  if (!none) return 0;
  if (all) return most;
  let low = 0, high = most;
  for (let i = 0; i < 60; i++) { const middle = (low + high) / 2; if (cheaper(middle)) low = middle; else high = middle; }
  return low;
}

export interface LoanCost {
  now: number;
  /** Null when the rate model is not known. It is never assumed to equal today's rate. */
  after: number | null;
  useNow: number | null; useAfter: number | null;
  /** Where a moving curve takes the rate in `days` days if use stays as the loan leaves it. Null when the curve doesn't move. */
  later: number | null; days: number;
  /** The loan only moves inside one pool, so its use and its rate stay the same. */
  samePool: boolean;
  estimated: boolean;
  /** Share of all loans of the pool that would be this one. Null without a model. */
  share: number | null;
  /** The use after which the rate climbs steeply, when the loan takes the pool past it. */
  pastBend: number | null;
}
/** The rate of a market before and after a loan of `loan` coins. `held`: how much of a loan that is being moved each pool lends already. */
export function loanCost(market: { borrowApr: number | null; loanRate?: LoanRateModel | null }, loan: number, held: ReadonlyMap<string, number> = new Map()): LoanCost | null {
  if (market.borrowApr === null || !Number.isFinite(market.borrowApr)) return null;
  const model = market.loanRate ?? null, there = model ? held.get(model.pool) ?? 0 : 0, samePool = there > 0 && there >= loan * (1 - 1e-6), added = samePool ? 0 : Math.max(0, loan - there), days = settings.laterDays, bend = model && bendOf(model);
  return {
    now: market.borrowApr, after: rateAfter(market.borrowApr, model, added), useNow: model && poolUse(model), useAfter: model && poolUse(model, added),
    later: model?.moves ? rateAfter(market.borrowApr, model, added, days) : null, days, samePool, estimated: !!model?.estimated,
    share: model && model.borrowed + added > 0 ? Math.max(loan, there) / (model.borrowed + added) : null, pastBend: added > 0 && bend !== null && poolUse(model!, added) > bend + 1e-9 ? bend : null,
  };
}
const wholePercent = (part: number) => `${Math.round(part * 100)}%`;
/** The limits that a suggested loan would cross in the pool it comes from. A loan that only moves inside its pool crosses none. */
export function loanWarnings(cost: LoanCost | null): string[] {
  if (!cost || cost.samePool) return [];
  return [
    cost.pastBend !== null && cost.useAfter !== null && `It would fill the pool to ${wholePercent(cost.useAfter)}. Above ${wholePercent(cost.pastBend)} the rate climbs steeply.`,
    cost.share !== null && cost.share * 100 > config.losses.limits.onePoolLoansPercent && `You would owe ${wholePercent(cost.share)} of everything lent out there.`,
  ].filter(x => x !== false);
}
