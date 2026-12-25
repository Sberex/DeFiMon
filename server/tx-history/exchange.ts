import { exchangeIds, exchangeNames, exchangeValue, type ExchangeId, type ExchangeResult } from '../../src/exchanges.js';
import { placeNames, type HistoryPlace } from '../../src/networks.js';
import type { SavedExchange, SavedExchangeParts, SavedExchangeValue } from '../../src/wallet-months.js';
import { EXCHANGES } from '../exchanges/client.js';
import { addParts, type AccountRecord, type Parts, type RecordReader, type RecordReaders, type TradeRecords } from '../exchanges/records.js';
import type { ExchangePast, PastMove } from '../hyperliquid/past.js';
import { emptyMonth, monthOf, type BookedLine, type LedgerRow, type RebuildResult } from './rebuild.js';
import { exchangeAccount, holdingKey } from './types.js';
import { moneyLine } from './unseen.js';
/**
 * A trading exchange as one more place in the rebuild, next to the networks. Its transactions are not replayed one by one:
 * its records give the account's value at each month start and every transfer in and out, and what is left is what was made
 * there. Where the records also name funding, closed trades and fees, these get lines of their own. The records are dropped
 * after weeks, so a month start keeps the value it was first saved with, and a finished month the split it was saved with.
 */
type Place = 'hyperliquid' | ExchangeId;
const round = (v: number) => Math.round(v * 100) / 100, seconds = (iso: string) => Date.parse(iso) / 1000, iso = (time: number) => new Date(time * 1000).toISOString();
export interface ExchangeInput {
  place?: Place; boundaries: number[]; anchorTime: number; /** What Wallet overview counts there at the end. */ closingUsd: number;
  /** Month starts of earlier rebuilds. */ saved?: SavedExchangeValue[]; /** Dollars for one of the coin the exchange counts in, at a time. */ usdc: (time: number) => number;
  /** What each month's trades brought. */ parts?: SavedExchangeParts[]; /** Where DeFiMon's own readings begin. What was there earlier is not known. */ first?: { time: number; usd: number };
}
/** Month starts whose value may still hold the vault leaders' part of the profit. */
export const timesBeforeLeaders = (boundaries: number[], saved: SavedExchangeValue[] = []) => boundaries.filter(t => saved.find(v => seconds(v.time) === t)?.leaderUsd === undefined);
/** Month starts that no earlier rebuild has saved. */
export const unsavedTimes = (boundaries: number[], saved: SavedExchangeValue[] = []) => boundaries.filter(t => !saved.some(v => seconds(v.time) === t));
/** The exchange's part of the rebuild, and every month start known by now. `past` has the ones that were not saved yet. */
export function rebuildExchange(past: ExchangePast, r: ExchangeInput): { result: RebuildResult; values: SavedExchangeValue[] } {
  const usd = (usdc: number, time: number) => round(usdc * r.usdc(time)), place = r.place ?? 'hyperliquid';
  const values: SavedExchangeValue[] = [...r.saved ?? [], ...past.values.map((v): SavedExchangeValue => ({ time: iso(v.time), usd: usd(v.usdc, v.time), lowUsd: usd(v.low, v.time), highUsd: usd(v.high, v.time) }))].sort((a, b) => a.time.localeCompare(b.time)).map((v): SavedExchangeValue => {
    const time = seconds(v.time), part = past.leaders.get(time); if (v.leaderUsd !== undefined || part === undefined) return v;
    const leaderUsd = usd(part, time); return { time: v.time, usd: round(v.usd - leaderUsd), lowUsd: round(v.lowUsd - leaderUsd), highUsd: round(v.highUsd - leaderUsd), leaderUsd };
  });
  const at = new Map(values.map(v => [seconds(v.time), v.usd]));
  return { result: exchangeResult(place, [...r.boundaries.map(t => ({ time: t, usd: r.first && !at.has(t) ? null : at.get(t)! })), { time: r.anchorTime, usd: r.closingUsd }], past.moves.map(m => row(place, m, r.usdc(m.time))), new Map(r.parts?.map(p => [p.month, inDollars(p, r.usdc(seconds(p.until)))])), r.first?.usd), values };
}
const row = (place: Place, m: PastMove, price: number): LedgerRow => {
  const usd = m.usdc * price, party = m.other && !m.bridge ? { address: m.other, contract: false } : undefined, otherNetwork = m.network ?? undefined, category = m.bridge ? 'Bridge' : usd > 0 ? 'Transfer in' : 'Transfer out';
  const notes = party ? [m.count > 1 ? `${m.count.toLocaleString('en-US')} small payments ${usd > 0 ? 'from' : 'to'} ${party.address}, added up for the month.` : `${usd > 0 ? 'From' : 'To'} ${party.address} on ${placeNames[place]}.`] : m.unexplained ? [`What the wallet had on ${placeNames[place]} changed by this much between two readings, and DeFiMon sees no payment or price that explains it. It is neither profit nor loss.`]
    : m.within ? [`${placeNames[place]} names what moved between two of its records, not each payment and its hour.`] : [];
  return { network: place, hash: m.hash, time: m.time, category, valueUsd: usd, principalUsd: usd, changes: [{ location: exchangeAccount(place).id, token: m.coin.toLowerCase(), amount: m.amount, usd }], notes,
    line: moneyLine({ category, otherNetwork, party }, usd), ...(m.within ? { within: m.within } : {}), ...(party ? { party } : {}), ...(otherNetwork ? { otherNetwork } : {}) };
};
type Split = Parts & { open?: number };
const SPLIT = [['received', 'funding-received'], ['paid', 'funding-paid'], ['closed', 'closed-trades'], ['fees', 'trading-fees'], ['open', 'open-trades']] as const;
const inDollars = (p: SavedExchangeParts, price: number): Split => Object.fromEntries(SPLIT.flatMap(([k]) => p[k] === undefined ? [] : [[k, p[k] * price]]));
/** Turns the values and the transfers between them into the rebuild's own form. Each month's result is what the transfers do not explain. */
function exchangeResult(place: HistoryPlace & Place, points: { time: number; /** Null: not known, and never zero. */ usd: number | null }[], ledger: LedgerRow[], parts: Map<string, Split>, firstUsd = 0): RebuildResult {
  const location = exchangeAccount(place).id, months: RebuildResult['months'] = {}, lines = new Map<string, BookedLine>(), paid = new Map<string, number>(), key = holdingKey(place, location, 'usd'), joined: NonNullable<RebuildResult['joined']> = {};
  const book = (month: string, line: BookedLine['line'], usd: number, inside: boolean) => { if (!usd) return; const k = `${month}|${line}`, b = lines.get(k) ?? { month, network: place, location, token: 'usd', line, usd: 0, inside }; b.usd += usd; lines.set(k, b); };
  for (const r of ledger) {
    const month = monthOf(r.time), m = months[month] ??= emptyMonth(), usd = r.principalUsd!;
    m.moneyInOut += usd; m.counts[r.category] = (m.counts[r.category] ?? 0) + 1; book(month, r.line!, usd, false); paid.set(`${month}|${location}`, (paid.get(`${month}|${location}`) ?? 0) + usd);
  }
  points.slice(0, -1).forEach((start, i) => {
    const month = monthOf(start.time), end = points[i + 1]!.usd; if (end === null) return;
    // The month in which it was seen first: what was there then is neither profit nor money that came in.
    if (start.usd === null) joined[month] = firstUsd;
    const m = months[month] ??= emptyMonth(), result = end - (start.usd ?? firstUsd) - m.moneyInOut, split = parts.get(month); let rest = result;
    m.market += result;
    for (const [part, line] of SPLIT) { const usd = split?.[part] ?? 0; rest -= usd; book(month, line, usd, true); }
    // Where everything is split, less than a dollar is the price of the dollar coin and rounding.
    book(month, split && SPLIT.every(([k]) => split[k] !== undefined) && Math.abs(rest) < 1 ? 'open-trades' : 'exchange-result', rest, true);
  });
  return {
    network: place, ledger, months, paid, lines: [...lines.values()], snapshots: points.map(p => ({ time: p.time, holdings: p.usd === null ? {} : { [key]: p.usd }, valueUsd: p.usd ?? 0, unpriced: [] })), joined,
    usage: [], expected: {}, gaps: [], measured: { read: 0, failed: 0 }, counted: new Set(), unmodeledRates: {}, snapped: [], unpricedTokens: [],
  };
}
/** The months of the report whose trades are still to be read, each with what is saved of it. */
export function monthsToSplit(boundaries: number[], end: number, saved: SavedExchangeParts[] = []): { month: string; from: number; to: number; saved?: SavedExchangeParts }[] {
  return boundaries.map((from, i) => ({ month: monthOf(from), from, to: boundaries[i + 1] ?? end, saved: saved.find(p => p.month === monthOf(from)) }))
    .filter((m, i) => m.saved ? seconds(m.saved.until) < m.to : i >= boundaries.length - EXCHANGES.records.mostMonths);
}
/** Reads on where the last rebuild stopped. When the exchange does not answer, what is saved stays as it is and the next rebuild goes on from there. */
export async function splitMonths(records: TradeRecords, months: ReturnType<typeof monthsToSplit>, saved: SavedExchangeParts[] = [], log: (message: string) => void = () => {}): Promise<SavedExchangeParts[]> {
  const out = new Map(saved.map(p => [p.month, p]));
  for (const { month, from, to, saved: had } of months) {
    // What a month could not say by now it will not say later either.
    if (had && had.received === undefined && had.closed === undefined) { out.set(month, { ...had, until: iso(to) }); continue; }
    try {
      const more = await records.parts(had ? seconds(had.until) : from, to), all = had ? addParts(had, more) : more, atStart = had?.openAtStart ?? await records.openAt?.(from) ?? undefined, atEnd = records.openAt ? await records.openAt(to) ?? undefined : undefined;
      const open = records.openAt ? atStart === undefined || atEnd === undefined ? undefined : atEnd - atStart : records.openFrom?.(from, to, all);
      out.set(month, { month, until: iso(to), ...all, ...(open === undefined ? {} : { open }), ...(atStart === undefined ? {} : { openAtStart: atStart }) });
    } catch (error) { log(`${month}: trades not read (${error instanceof Error ? error.message : 'error'})`); }
  }
  return [...out.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** An exchange whose records could be read, ready for the rebuild once prices are known. */
export interface PlaceRead { place: ExchangeId; reader: RecordReader; accounts: string[]; records: AccountRecord[]; saved?: SavedExchange; closingUsd: number }
export interface PlacesRequest { wallet: string; now: ExchangeResult[]; saved?: SavedExchange[]; readers: RecordReaders; from: number; end: number; log?: (message: string) => void }
/** Reads the past of every exchange that the wallet uses or used in an earlier rebuild. One that keeps no records is left out here. */
export async function readPlaces({ wallet, now, saved = [], readers, from, end, log = () => {} }: PlacesRequest): Promise<{ places: PlaceRead[]; failures: string[] }> {
  const places: PlaceRead[] = [], failures: string[] = [];
  await Promise.all((Object.entries(readers) as [ExchangeId, RecordReader][]).map(async ([place, reader]) => {
    const today = now.find(r => r.exchange === place), had = saved.find(s => s.place === place && s.values.length), name = exchangeNames[place]; if (!had && !today?.accounts.length && !today?.shares.length) return;
    try {
      if (today?.status === 'error') throw new Error('not read at the closing check');
      const accounts = [...new Set([...had?.accounts ?? [], ...today?.accounts.map(a => a.id) ?? []])], records = await reader.read(wallet, today ?? null, accounts, from, end);
      if (!records) { failures.push(`${name} keeps no records of everything the wallet has there, so only its closing balance is included.`); return; }
      places.push({ place, reader, accounts, records, ...(had ? { saved: had } : {}), closingUsd: today ? exchangeValue(today) : 0 }); log(`${place}: ${records.reduce((n, r) => n + r.points.length, 0)} saved days read`);
    } catch (error) {
      log(`${place}: past not read (${error instanceof Error ? error.message : 'error'})`);
      // Without it, months already saved would lose that money. The saved report is better than one with a hole.
      if (had) throw new Error(`${name} did not answer. Previous report retained.`);
      if (today?.status !== 'error') failures.push(`${name} did not give its earlier records, so only its closing balance is included.`);
    }
  }));
  return { places: places.sort((a, b) => exchangeIds.indexOf(a.place) - exchangeIds.indexOf(b.place)), failures };
}
/** What DeFiMon itself saw on the other exchanges without records, one figure for each rebuild. Of past months only the figures next to a month start are kept. */
export function keepReadings(now: ExchangeResult[], saved: SavedExchange[] = [], replayed: ReadonlySet<ExchangeId>, end: number): SavedExchange[] {
  const out: SavedExchange[] = [];
  for (const place of exchangeIds) {
    if (replayed.has(place)) continue;
    const had = saved.find(s => s.place === place)?.readings ?? [], today = now.find(r => r.exchange === place); if (today?.status === 'error' || !today && !had.length) { if (had.length) out.push({ place, accounts: [], values: [], readings: had }); continue; }
    const all = [...had.filter(r => seconds(r.time) < end), { time: iso(end), usd: round(today ? exchangeValue(today) : 0) }];
    if (!had.length && !all[0]!.usd) continue;
    out.push({ place, accounts: today?.accounts.map(a => a.id) ?? [], values: [], readings: all.filter((r, i) => !i || i === all.length - 1 || r.time.slice(0, 7) !== all[i - 1]!.time.slice(0, 7) || r.time.slice(0, 7) !== all[i + 1]!.time.slice(0, 7)) });
  }
  return out;
}
