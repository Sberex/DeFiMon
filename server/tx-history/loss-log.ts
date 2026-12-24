import config from '../../config/config.json' with { type: 'json' };
import type { LossEvent, LossKind, LossLine, LossLog } from '../../src/manifest.js';
import { principal, type BridgePair } from './bridges.js';
import { monthOf, type LedgerRow } from './rebuild.js';
/** How many of a month's largest losses are listed one by one. */
const LISTED = config.losses.listedPerMonth, SMALLEST = config.losses.smallestListedUsd, STRICT = config.losses.limits.peggedSlippagePercent;
const round = (v: number) => Math.round(v * 100) / 100 || 0;
/**
 * Every transaction that cost money, by what cost it (DeFiMon Manifest, step 8). Each kind's losses and gains add up to its
 * line on the statement, so nothing is counted twice and nothing is left out.
 */
export function lossLog(rows: LedgerRow[], pairs: BridgePair[], tell: (row: LedgerRow) => string, openings: Map<string, number>): LossLog {
  const kinds = new Map<string, LossKind>(), events: LossEvent[] = [], swaps = new Map<string, LossLog['swaps'][number]>(), bridges: LossLog['bridges'] = [], legs = new Set(pairs.flatMap(p => [p.out, p.in]));
  const count = (line: LossLine, row: LedgerRow, usd: number, listed = true) => {
    const month = monthOf(row.time), key = `${month}|${line}`, k = kinds.get(key) ?? { month, line, losses: 0, lost: 0, gained: 0 };
    if (usd < 0) { k.lost += usd; if (usd <= -0.005) k.losses++; } else k.gained += usd;
    kinds.set(key, k); if (listed && usd <= -SMALLEST) events.push({ month, line, usd: round(usd), time: new Date(row.time * 1000).toISOString(), network: row.network, hash: row.hash, what: tell(row), ...(row.allowed !== undefined ? { allowedPercent: Number((row.allowed * 100).toPrecision(3)) } : {}) });
  };
  for (const row of rows) {
    if (row.gasUsd) count('gas', row, -row.gasUsd);
    if (row.incomplete || legs.has(row)) continue;
    if (row.attack) count('mev', row, -row.attack.usd);
    if (row.line === 'copied-address') count(row.line, row, principal(row));
    if (row.line === 'swap-cost' || row.line === 'liquidation' || row.line === 'option-settlement') count(row.line, row, principal(row) + (row.attack?.usd ?? 0));
    if (row.looked !== undefined) {
      const month = monthOf(row.time), s = swaps.get(month) ?? { month, swaps: 0, checked: 0, read: 0, loose: 0, couldLoseUsd: 0 }; swaps.set(month, s);
      s.swaps++; if (row.looked) s.checked++; if (row.allowed === undefined) continue;
      s.read++; if (row.allowed * 100 > STRICT * 1.05) { s.loose++; s.couldLoseUsd += row.allowed * Math.max(0, ...row.changes.map(c => c.amount < 0 && c.usd ? -c.usd : 0)); }
    }
  }
  const largest = new Map<string, LossLog['bridges'][number]>();
  for (const { out, in: arrived } of pairs) {
    if (!out.incomplete && !arrived.incomplete) count('bridge-cost', arrived, principal(out) + principal(arrived));
    const month = monthOf(out.time), usd = -principal(out), before = largest.get(month), own = openings.get(month) ?? 0;
    if (usd > (before?.usd ?? 0)) largest.set(month, { month, usd: round(usd), percentOfNetValue: own > 0 ? round(usd / own * 100) : null, hash: out.hash, network: out.network });
  }
  bridges.push(...largest.values());
  const byMonth = new Map<string, LossEvent[]>(); for (const e of events.sort((a, b) => a.usd - b.usd)) byMonth.set(e.month, [...byMonth.get(e.month) ?? [], e]);
  const order = <T extends { month: string }>(list: T[]) => list.sort((a, b) => a.month.localeCompare(b.month));
  return { kinds: order([...kinds.values()].map(k => ({ ...k, lost: round(k.lost), gained: round(k.gained) })).filter(k => k.lost || k.gained)), events: [...byMonth.values()].flatMap(list => list.slice(0, LISTED)).sort((a, b) => a.usd - b.usd), swaps: order([...swaps.values()].map(s => ({ ...s, couldLoseUsd: round(s.couldLoseUsd) }))), bridges: order(bridges) };
}
