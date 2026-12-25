import parameters from '../config/config.json' with { type: 'json' };
/**
 * How often things really broke (DeFiMon Manifest, section Risk). Pure arithmetic on DefiLlama's data: the script
 * scripts/refresh-risk-rates.ts reads it once a month and stores the result with its date in config/risk-rates.json.
 */
export interface CoinHistory { symbol: string; mechanism: string; /** Day number → price in dollars. */ prices: Map<number, number>; /** Day number → dollars in circulation. */ circulating: Map<number, number> }
export interface BreakRate { percentAYear: number; low: number; high: number; events: number; coins: number; coinYears: number }
export const BREAK = { minimumUsd: parameters.coinBreaks.minimumUsd, under: parameters.coinBreaks.underUsd, days: parameters.coinBreaks.days };
const round = (n: number, digits = 1) => Number(n.toFixed(digits));

/** The range that holds the true rate in 95 of 100 cases when `events` were seen (exact Poisson limits). */
export function poissonRange(events: number): [number, number] {
  const atMost = (k: number, mean: number) => { let term = Math.exp(-mean), sum = term; for (let i = 1; i <= k; i++) sum += term *= mean / i; return sum; };
  const solve = (f: (mean: number) => boolean) => { let low = 0, high = events * 3 + 20; for (let i = 0; i < 60; i++) { const mid = (low + high) / 2; if (f(mid)) low = mid; else high = mid; } return (low + high) / 2; };
  return [events ? solve(m => 1 - atMost(events - 1, m) < 0.025) : 0, solve(m => atMost(events, m) > 0.025)];
}
/**
 * Breaks of coins of $10 million or more: the price stays under $0.80 for 30 days in a row. A coin is watched from its first
 * day near $1 until it breaks or falls under $10 million (with 30 days more, because a broken coin shrinks at once).
 */
export function breakRate(all: CoinHistory[], mechanism: (m: string) => boolean): BreakRate & { broken: { symbol: string; day: number; price: number }[] } {
  let years = 0, coins = 0; const broken: { symbol: string; day: number; price: number }[] = [];
  for (const c of all) {
    if (!mechanism(c.mechanism)) continue;
    const days = [...c.prices.keys()].sort((a, b) => a - b), large = days.filter(d => (c.circulating.get(d) ?? 0) >= BREAK.minimumUsd), first = large.find(d => c.prices.get(d)! >= 0.95 && c.prices.get(d)! <= 1.3);
    if (large.length < 30 || first === undefined) continue;
    const last = large[large.length - 1]!; let run = 0, hit: number | null = null; coins++;
    for (const d of days) { if (d < first) continue; if (d > last + 30) break; run = c.prices.get(d)! < BREAK.under ? run + 1 : 0; if (run === BREAK.days) { hit = d; break; } }
    if (hit !== null) { const month = days.filter(d => d > hit! - 30 && d <= hit!).map(d => c.prices.get(d)!).sort((a, b) => a - b); broken.push({ symbol: c.symbol, day: hit, price: month[Math.floor(month.length / 2)]! }); }
    years += (Math.min(hit ?? Infinity, last) - first) / 365;
  }
  const [low, high] = poissonRange(broken.length);
  return { percentAYear: round(broken.length / years * 100), low: round(low / years * 100), high: round(high / years * 100), events: broken.length, coins, coinYears: Math.round(years), broken };
}
export interface Hack { date: number; amount: number | null; returnedFunds?: number | null; targetType?: string | null }
/** Money lost to DeFi hacks less money returned, as a share of the average deposits, by year and on average. */
export function hackRate(hacks: Hack[], deposits: { date: number; tvl: number }[], years: number[]): { percentAYear: number; low: number; high: number } {
  const year = (t: number) => new Date(t * 1000).getUTCFullYear();
  const rates = years.map(y => { const held = deposits.filter(d => year(d.date) === y); return hacks.filter(h => year(h.date) === y && h.targetType?.includes('DeFi')).reduce((s, h) => s + (h.amount ?? 0) - (h.returnedFunds ?? 0), 0) / (held.reduce((s, d) => s + d.tvl, 0) / held.length) * 100; });
  if (!rates.length || !rates.every(Number.isFinite)) throw new Error('Hacks or deposits are missing for a year.');
  return { percentAYear: round(rates.reduce((s, r) => s + r, 0) / rates.length), low: round(Math.min(...rates)), high: round(Math.max(...rates)) };
}
/** Moves over 30 days in whole percent: the average of the worst 2.5%, the worst of all, and the average of the best 2.5%, which is what hurts a short. */
export function monthFalls(prices: Map<number, number>): { bad: number; worst: number; rise: number } {
  const changes = [...prices].flatMap(([d, p]) => prices.has(d - 30) ? [p / prices.get(d - 30)! - 1] : []).sort((a, b) => a - b), part = Math.max(1, Math.floor(changes.length * 0.025)), tail = changes.slice(0, part);
  if (changes.length < 365) throw new Error('Less than a year of prices.');
  return { bad: Math.round(-tail.reduce((s, x) => s + x, 0) / tail.length * 100), worst: Math.round(-changes[0]! * 100), rise: Math.round(changes.slice(-part).reduce((s, x) => s + x, 0) / part * 100) };
}
interface Rates { coinBreak: { cash: BreakRate; other: BreakRate }; hack: { percentAYear: number }; badMonth: { fallPercent: Record<string, number> }; risingMonth: { risePercent: Record<string, number> } }
/** A new figure far from the last one is more often broken data than a changed world: a person has to look first. */
export function suspicious(before: Rates, after: Rates): string[] {
  const out: string[] = [], jump = (name: string, a: number, b: number) => { if (!(b > 0) || Math.max(a, b) / Math.min(a, b) > 1.5) out.push(`${name} went from ${a}% to ${b}%`); };
  for (const kind of ['cash', 'other'] as const) { const a = before.coinBreak[kind], b = after.coinBreak[kind]; if (b.coinYears < a.coinYears * 0.9 || b.coins < a.coins * 0.9) out.push(`The sample of ${kind} coins shrank from ${a.coinYears} to ${b.coinYears} coin-years`); }
  jump('Broken coins', before.coinBreak.other.percentAYear, after.coinBreak.other.percentAYear); jump('Hacks', before.hack.percentAYear, after.hack.percentAYear);
  for (const [coin, fall] of Object.entries(before.badMonth.fallPercent)) jump(`A bad month for ${coin}`, fall, after.badMonth.fallPercent[coin] ?? 0);
  for (const [coin, rise] of Object.entries(before.risingMonth.risePercent)) jump(`A month of rising prices for ${coin}`, rise, after.risingMonth.risePercent[coin] ?? 0);
  return out;
}
