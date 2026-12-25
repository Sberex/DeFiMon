import type { SavedExchangeValue } from '../../src/wallet-months.js';
import type { ExchangePast, PastMove } from '../hyperliquid/past.js';
import { emptyMonth, monthOf, type BookedLine, type LedgerRow, type RebuildResult } from './rebuild.js';
import { EXCHANGE, holdingKey } from './types.js';
import { moneyLine } from './unseen.js';
/**
 * Hyperliquid's own exchange as one more place in the rebuild, next to the networks. Its transactions are not replayed one
 * by one: Hyperliquid's records give the account's value at each month start and every transfer in and out, and what is
 * left is what trading, funding, lending and vaults made there together. Hyperliquid drops its close records after 30
 * days, so a month start keeps the value it was first saved with.
 */
const PLACE = 'hyperliquid', round = (v: number) => Math.round(v * 100) / 100;
export interface ExchangeInput {
  boundaries: number[]; anchorTime: number; /** What Wallet overview counts there at the end. */ closingUsd: number;
  /** Month starts of earlier rebuilds. */ saved?: SavedExchangeValue[]; /** Dollars for one USDC at a time: Hyperliquid counts in USDC. */ usdc: (time: number) => number;
}
/** Month starts that no earlier rebuild has saved. */
/** Month starts whose value may still hold the vault leaders' part of the profit. */
export const timesBeforeLeaders = (boundaries: number[], saved: SavedExchangeValue[] = []) => boundaries.filter(t => saved.find(v => Date.parse(v.time) / 1000 === t)?.leaderUsd === undefined);
export const unsavedTimes = (boundaries: number[], saved: SavedExchangeValue[] = []) => boundaries.filter(t => !saved.some(v => Date.parse(v.time) / 1000 === t));
/** The exchange's part of the rebuild, and every month start known by now. `past` has the ones that were not saved yet. */
export function rebuildExchange(past: ExchangePast, r: ExchangeInput): { result: RebuildResult; values: SavedExchangeValue[] } {
  const usd = (usdc: number, time: number) => round(usdc * r.usdc(time));
  const values: SavedExchangeValue[] = [...r.saved ?? [], ...past.values.map((v): SavedExchangeValue => ({ time: new Date(v.time * 1000).toISOString(), usd: usd(v.usdc, v.time), lowUsd: usd(v.low, v.time), highUsd: usd(v.high, v.time) }))].sort((a, b) => a.time.localeCompare(b.time)).map((v): SavedExchangeValue => {
    const time = Date.parse(v.time) / 1000, part = past.leaders.get(time); if (v.leaderUsd !== undefined || part === undefined) return v;
    const leaderUsd = usd(part, time); return { time: v.time, usd: round(v.usd - leaderUsd), lowUsd: round(v.lowUsd - leaderUsd), highUsd: round(v.highUsd - leaderUsd), leaderUsd };
  });
  const at = new Map(values.map(v => [Date.parse(v.time) / 1000, v.usd]));
  return { result: exchangeResult([...r.boundaries.map(t => ({ time: t, usd: at.get(t)! })), { time: r.anchorTime, usd: r.closingUsd }], past.moves.map(m => row(m, r.usdc(m.time)))), values };
}
const row = (m: PastMove, price: number): LedgerRow => {
  const usd = m.usdc * price, party = m.other && !m.bridge ? { address: m.other, contract: false } : undefined, otherNetwork = m.network ?? undefined, category = m.bridge ? 'Bridge' : usd > 0 ? 'Transfer in' : 'Transfer out';
  const notes = party ? [m.count > 1 ? `${m.count.toLocaleString('en-US')} small payments ${usd > 0 ? 'from' : 'to'} ${party.address}, added up for the month.` : `${usd > 0 ? 'From' : 'To'} ${party.address} on Hyperliquid.`] : [];
  return { network: PLACE, hash: m.hash, time: m.time, category, valueUsd: usd, principalUsd: usd, changes: [{ location: EXCHANGE, token: m.coin.toLowerCase(), amount: m.amount, usd }], notes,
    line: moneyLine({ category, otherNetwork, party }, usd), ...(party ? { party } : {}), ...(otherNetwork ? { otherNetwork } : {}) };
};
/** Turns the values and the transfers between them into the rebuild's own form. Each month's result is what the transfers do not explain. */
function exchangeResult(points: { time: number; usd: number }[], ledger: LedgerRow[]): RebuildResult {
  const months: RebuildResult['months'] = {}, lines = new Map<string, BookedLine>(), paid = new Map<string, number>(), key = holdingKey(PLACE, EXCHANGE, 'usd');
  const book = (month: string, line: BookedLine['line'], usd: number, inside: boolean) => { const k = `${month}|${line}`, b = lines.get(k) ?? { month, network: PLACE, location: EXCHANGE, token: 'usd', line, usd: 0, inside }; b.usd += usd; lines.set(k, b); };
  for (const r of ledger) {
    const month = monthOf(r.time), m = months[month] ??= emptyMonth(), usd = r.principalUsd!;
    m.moneyInOut += usd; m.counts[r.category] = (m.counts[r.category] ?? 0) + 1; book(month, r.line!, usd, false); paid.set(`${month}|${EXCHANGE}`, (paid.get(`${month}|${EXCHANGE}`) ?? 0) + usd);
  }
  points.slice(0, -1).forEach((start, i) => {
    const month = monthOf(start.time), m = months[month] ??= emptyMonth(), result = points[i + 1]!.usd - start.usd - m.moneyInOut;
    m.market += result; if (result) book(month, 'exchange-result', result, true);
  });
  return {
    network: PLACE, ledger, months, paid, lines: [...lines.values()], snapshots: points.map(p => ({ time: p.time, holdings: { [key]: p.usd }, valueUsd: p.usd, unpriced: [] })),
    usage: [], expected: {}, gaps: [], measured: { read: 0, failed: 0 }, counted: new Set(), unmodeledRates: {}, snapped: [], unpricedTokens: [],
  };
}
