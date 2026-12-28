/**
 * What a Yieldbasis share is worth after a sudden fall (docs/amms/yieldbasis-specification.md, Risk). On the way down the Curve pool
 * buys more of the coin while the loan stays the same, so the loss is larger than the coins of today suggest. The pool's price
 * follows the market at every point of its curve, and there the pool is worth the least it can be: that finds the new coins.
 */
export interface PoolState { /** crvUSD and coins in the pool. */ stable: number; coin: number; /** The pool's middle price and its invariant. */ scale: number; d: number; /** As the pool counts them: 50,000 and 10¹⁸ are 5 and 1. */ a: number; gamma: number }
/** For one side of the pool (in crvUSD), the other side (coins × middle price). */
type Curve = (x: number) => number;
/** Yieldbasis' newer pools: Curve's stablecoin formula around the middle price. */
function flat({ a, d }: PoolState): Curve { const ann = a / 5000; return x => { const b = x + d / ann - d, c = d ** 3 / (4 * x * ann); return (Math.sqrt(b * b + 4 * c) - b) / 2; }; }
/** The older pools: Curve's formula for two unlike coins. It has no closed solution, so it is searched. */
function curved({ a, gamma, d }: PoolState): Curve {
  const ann = a / 10_000, g = gamma / 1e18;
  return x => { let low = 0, high = d * d / (4 * x); for (let i = 0; i < 60; i++) { const y = (low + high) / 2, k = 4 * x * y / (d * d), open = (g + 1 - k) / g; if (x + y - d < d * open * open * (1 - k) / (ann * k)) low = y; else high = y; } return (low + high) / 2; };
}
/** The formula that this pool follows. A pool that fits neither gets none, so nothing is guessed. */
export function curveOf(pool: PoolState): Curve | null {
  if (!(pool.stable > 0 && pool.coin > 0 && pool.scale > 0 && pool.d > 0 && pool.a > 0 && pool.gamma > 0)) return null;
  return [flat(pool), curved(pool)].find(f => Math.abs(f(pool.stable) / (pool.coin * pool.scale) - 1) < 0.001) ?? null;
}
/** The pool's worth in crvUSD once its own price has met `price`. */
export function poolWorth(pool: PoolState, curve: Curve, price: number): number {
  const at = (log: number) => { const x = pool.d * Math.exp(log); return x + curve(x) * price / pool.scale; }, ratio = (Math.sqrt(5) - 1) / 2;
  let low = -14, high = 3, a = high - ratio * (high - low), b = low + ratio * (high - low), fa = at(a), fb = at(b);
  for (let i = 0; i < 60; i++) if (fa < fb) { high = b; b = a; fb = fa; a = high - ratio * (high - low); fa = at(a); } else { low = a; a = b; fa = fb; b = low + ratio * (high - low); fb = at(b); }
  return Math.min(fa, fb);
}
/** Every 5% from 0% to 95%. */
export const FALL_STEP = 0.05;
/**
 * The part of a share's worth that is left after each fall, and the fall that leaves nothing. `coin` and `stable` are what the
 * share takes out today (`stable` after its part of the loan), `price` is the market's, in crvUSD.
 */
export function fallsOf(pool: PoolState, coin: number, stable: number, price: number): { left: number[]; gone: number | null } | null {
  const curve = curveOf(pool), today = coin * price + stable; if (!curve || !(today > 0) || !(coin > 0)) return null;
  const part = coin / pool.coin, loan = part * pool.stable - stable, worth = (fall: number) => (part * poolWorth(pool, curve, price * (1 - fall)) - loan) / today;
  const start = worth(0); if (!(start > 0.9 && start < 1.01)) return null;
  const left = Array.from({ length: 20 }, (_, i) => i ? Math.round(Math.max(0, worth(i * FALL_STEP)) * 1e5) / 1e5 : 1); if (loan <= 0) return { left, gone: null };
  let low = 0, high = 1 - 1e-6; if (worth(high) > 0) return { left, gone: null }; for (let i = 0; i < 40; i++) { const middle = (low + high) / 2; if (worth(middle) > 0) low = middle; else high = middle; }
  return { left, gone: high };
}
