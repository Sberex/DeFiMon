import { readFileSync } from 'node:fs';
import type { NetworkId } from '../../src/types.js';
import { parsePendleRegistry, type PendlePairIdentity } from '../pendle-registry.js';
import { evmChains } from '../token-registry.js';
import { MAX_INTEREST_APR } from './limits.js';
/**
 * Pendle tokens (DeFiMon Manifest rules 5 and 6). A PT pays one unit of its accounting asset at maturity, so buying it
 * below one locks in a yield, earned evenly day by day. A YT pays the yield until the same date and is worth nothing
 * after it, so what it cost is used up evenly. Any other move of their market price is a price result.
 */
export interface PendleTerm { kind: 'PT' | 'YT'; expiry: number; /** The accounting asset one PT pays. */ unit: { network: NetworkId; token: string }; pair: string }
const YEAR = 31_536_000, ZERO = /^0x0{40}$/i;
const networkOf = new Map(Object.entries(evmChains).map(([network, c]) => [c.chainId, network as NetworkId]));
let terms: Map<string, PendleTerm> | null = null;
function load() {
  const file = parsePendleRegistry(JSON.parse(readFileSync(new URL('../../analysis/pendle-assets.json', import.meta.url), 'utf8'))), out = new Map<string, PendleTerm>();
  const add = (p: PendlePairIdentity) => {
    const network = networkOf.get(p.chainId), unitNetwork = networkOf.get(p.accountingAsset.chainId); if (!network || !unitNetwork) return;
    const term = { expiry: Date.parse(p.expiry) / 1000, unit: { network: unitNetwork, token: ZERO.test(p.accountingAsset.address) ? 'native' : p.accountingAsset.address.toLowerCase() }, pair: `${network}:${p.pt.address.toLowerCase()}` };
    out.set(`${network}:${p.pt.address.toLowerCase()}`, { kind: 'PT', ...term }); out.set(`${network}:${p.yt.address.toLowerCase()}`, { kind: 'YT', ...term });
  };
  file.markets.forEach(add); file.pairs.forEach(add);
  for (const b of file.bridgedTokens ?? []) { const network = networkOf.get(b.chainId), home = out.get(`${networkOf.get(b.canonicalChainId)}:${b.canonicalAddress.toLowerCase()}`); if (network && home) out.set(`${network}:${b.address.toLowerCase()}`, home); }
  return out;
}
export const pendleTerm = (network: NetworkId, token: string): PendleTerm | null => (terms ??= load()).get(`${network}:${token.toLowerCase()}`) ?? null;

export interface FixedYieldInput {
  term: PendleTerm;
  /** Tokens held (all places together) when the history starts; its price that day is the starting cost. */
  opening: number; from: number;
  /** Net tokens gained (+) or given up (−), oldest first. */
  moves: { t: number; amount: number }[];
  price(t: number): number | null; unitPrice(t: number): number | null;
}
/**
 * USD one token earns (PT) or uses up (YT, negative) between two times. Each purchase locks in its own rate; selling part
 * gives up the same part of every purchase (average cost). A rate no fixed yield can have is not booked: the price
 * result keeps the whole move.
 */
export function fixedYield(input: FixedYieldInput): (from: number, to: number) => number {
  const { term } = input, steps: { t: number; perSecond: number }[] = [];
  let amount = 0, total = 0;
  const buy = (t: number, quantity: number) => {
    const p = input.price(t), u = input.unitPrice(t), left = term.expiry - t;
    amount += quantity;
    if (p === null || !u || p <= 0 || left <= 0) return;
    const cost = p / u, perSecond = (term.kind === 'PT' ? 1 - cost : -cost) / left;
    if (term.kind === 'YT' || Math.abs(perSecond) * YEAR / cost <= MAX_INTEREST_APR) total += quantity * perSecond;
  };
  const step = (t: number) => steps.push({ t, perSecond: amount > 1e-12 ? total / amount : 0 });
  if (input.opening > 1e-12) buy(input.from, input.opening);
  step(input.from);
  for (const m of [...input.moves].sort((a, b) => a.t - b.t)) {
    if (m.amount > 0) buy(m.t, m.amount);
    else { const kept = amount > 1e-12 ? Math.max(0, 1 + m.amount / amount) : 0; total *= kept; amount *= kept; }
    step(m.t);
  }
  return (from, to) => {
    let at = steps[0]!; for (const s of steps) if (s.t <= from) at = s; else break;
    const end = Math.min(to, term.expiry);
    return end > from ? at.perSecond * (end - from) * (input.unitPrice(end) ?? 0) : 0;
  };
}
