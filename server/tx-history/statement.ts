import parameters from '../../config/config.json' with { type: 'json' };
import { isNetworkId, type HistoryPlace } from '../../src/networks.js';
import { EXCHANGE_LINES, STATEMENT_LINES, statementTotals, type Evidence, type Lines, type PositionStatement, type StatementLine, type StatementMonth } from '../../src/manifest.js';
import { describeHolding } from '../protocol-descriptions.js';
import { principal, type BridgePair } from './bridges.js';
import { attributeTrades, sameKind } from './pnl.js';
import type { PriceBook } from './prices.js';
import { monthOf, type LedgerRow, type RebuildResult } from './rebuild.js';
import { exchangeAccount, isExchangeAccount, splitKey, type Location } from './types.js';
/** Positions smaller than this all month, with results below a dollar, are left out of the positions list (not of the statement). */
const SMALL = parameters.manifest.smallPositionUsd;
const round = (v: number) => Math.round(v * 100) / 100 || 0;
const rounded = (lines: Lines) => Object.fromEntries((Object.keys(STATEMENT_LINES) as StatementLine[]).flatMap(l => { const v = round(lines[l] ?? 0); return v ? [[l, v]] : []; })) as Lines;
const EVIDENCE: Record<StatementLine, Evidence> = {
  'deposit-interest': 'calculated', 'loan-interest': 'calculated', 'savings-yield': 'calculated', 'fixed-yield': 'calculated', 'bought-yield': 'calculated', 'pool-result': 'estimated', rewards: 'measured', 'option-premium': 'measured',
  'new-money': 'measured', 'living-expenses': 'measured', 'own-accounts': 'measured', invested: 'measured', 'investment-back': 'measured', 'unexplained-in': 'measured', 'unexplained-out': 'measured', 'copied-address': 'measured',
  gas: 'measured', 'bridge-cost': 'measured', sold: 'estimated', 'swap-cost': 'estimated', mev: 'estimated', liquidation: 'estimated', 'option-settlement': 'measured', 'exchange-result': 'calculated', 'funding-received': 'calculated', 'funding-paid': 'calculated', 'closed-trades': 'calculated', 'trading-fees': 'calculated', 'open-trades': 'calculated', price: 'estimated', 'money-in': 'measured', 'money-out': 'measured', unseen: 'measured', 'not-classified': 'unknown',
};
/** Money that changed how much of the owner's own money DeFiMon was looking at. */
const FLOWS = new Set<StatementLine>(['money-in', 'money-out', 'unseen']);
const MONEY = new Set<StatementLine>(['money-in', 'money-out']);
export interface StatementInput {
  months: { month: string; opening: number; closing: number; /** When the month, or the report, ends (Unix seconds). */ end: number; /** What an exchange held at one of its ends is an estimate. */ estimated?: boolean; /** What exchanges held when DeFiMon first saw them. */ joined?: { time: number; usd: number }[] }[]; results: RebuildResult[]; pairs: BridgePair[]; prices: PriceBook;
  /** The line of every payment from or to a person or an exchange (questions.ts). Without it they stay on Money in and Money out. */ payments?: Map<LedgerRow, StatementLine>;
  locations: Map<string, Location>; symbol: (network: HistoryPlace, token: string) => string; category?: (network: HistoryPlace, token: string) => string | undefined;
}
/** The block a holding is, in the Manifest's words, or null when no protocol description covers it. */
export function blockOf(input: Pick<StatementInput, 'prices' | 'locations' | 'symbol' | 'category'>, network: HistoryPlace, location: string, token: string, amount: number, time: number) {
  return describeHolding({ network, location, token, amount, symbol: input.symbol(network, token), kind: input.locations.get(location)?.kind, category: input.category?.(network, token) ?? null, hasRate: input.prices.rate(network, token, time) !== null })?.instrument.block ?? null;
}
/**
 * The DeFiMon Manifest's statement: every month's change in net value on the statement's lines, and the same for every
 * position. The lines come from the replay's own bookings, so positions add up to the statement; what no line explains is
 * Not classified, with its ins and outs apart.
 */
export function buildStatement(input: StatementInput): { months: StatementMonth[]; positions: PositionStatement[] } {
  const { results, pairs, payments } = input, legs = new Map<LedgerRow, BridgePair>(); for (const p of pairs) { legs.set(p.out, p); legs.set(p.in, p); }
  const released = attributeTrades(results, pairs, { sameKind }).byMonth;
  const months = input.months.map(({ month, opening, closing, end, estimated, joined = [] }): StatementMonth => {
    const lines: Lines = {}, add = (line: StatementLine, usd: number) => { lines[line] = (lines[line] ?? 0) + usd; };
    let knownIn = 0, knownOut = 0, counted = 0, interest = 0;
    for (const r of results) for (const b of r.lines) if (b.month === month) {
      if (payments && MONEY.has(b.line)) continue;
      if (b.line === 'not-classified') { if (b.usd > 0) knownIn += b.usd; else knownOut += b.usd; continue; }
      if (b.line === 'deposit-interest' || b.line === 'loan-interest') { interest += Math.abs(b.usd); if (r.counted.has(`${month}|${b.location}`)) counted += Math.abs(b.usd); }
      add(b.line, b.usd);
    }
    // A matched bridge transfer is not money in or out: only what it cost is booked, when it arrives.
    for (const [row, pair] of legs) if (monthOf(row.time) === month && !row.incomplete) { const usd = principal(row), line = row.line ?? (usd > 0 ? 'money-in' : 'money-out'); if (!payments || !MONEY.has(line)) add(line, -usd); if (row === pair.in) add('bridge-cost', principal(pair.out) + principal(pair.in)); }
    for (const [row, line] of payments ?? []) if (monthOf(row.time) === month) add(line, principal(row));
    let flowDays = joined.reduce((s, x) => s + x.usd * (end - x.time) / 86_400, 0);
    for (const r of results) for (const row of r.ledger) if (monthOf(row.time) === month && !row.incomplete && !legs.has(row) && row.line && FLOWS.has(row.line)) flowDays += principal(row) * (end - row.time) / 86_400;
    const sold = released.get(month) ?? 0; add('sold', sold); add('price', -sold);
    const explained = Object.values(lines).reduce((s, v) => s + v, 0), first = joined.reduce((s, x) => s + x.usd, 0), rest = closing - opening - explained - first, other = rest - knownIn - knownOut;
    lines['not-classified'] = rest;
    const evidence: StatementMonth['evidence'] = {}, shown = rounded(lines);
    for (const l of Object.keys(shown) as StatementLine[]) evidence[l] = (l === 'deposit-interest' || l === 'loan-interest') && interest && counted / interest > 0.99 ? 'measured' : estimated && EXCHANGE_LINES.some(e => e === l) ? 'estimated' : EVIDENCE[l];
    return { month, opening: round(opening), closing: round(closing), lines: shown, evidence, totals: Object.fromEntries(Object.entries(statementTotals(lines)).map(([k, v]) => [k, round(v)])) as unknown as StatementMonth['totals'],
      unclassifiedIn: round(knownIn + Math.max(0, other)), unclassifiedOut: round(knownOut + Math.min(0, other)), flowDays: round(flowDays), ...(first ? { valuationAdjustment: round(first), closingOnlyUsd: round(first) } : {}) };
  });
  return { months, positions: positionStatements(input) };
}
function positionStatements(input: StatementInput): PositionStatement[] {
  const out: PositionStatement[] = [], wanted = new Set(input.months.map(m => m.month));
  for (const r of input.results) {
    const rows = new Map<string, { lines: Lines; inside: number }>();
    const row = (month: string, location: string) => { const k = `${month}|${location}`; let x = rows.get(k); if (!x) rows.set(k, x = { lines: {}, inside: 0 }); return x; };
    for (const b of r.lines) if (wanted.has(b.month)) { const x = row(b.month, b.location); x.lines[b.line] = (x.lines[b.line] ?? 0) + b.usd; if (b.inside) x.inside += b.usd; }
    const coins = new Map<string, { owned: Set<string>; owed: Set<string> }>();
    const coin = (month: string, location: string, token: string, side: number, time: number) => { if (location === 'wallet' || isExchangeAccount(location) || !side) return; const block = blockOf(input, r.network, location, token, side, time), owed = block ? block === 'debt' : side < 0; const k = `${month}|${location}`, x = coins.get(k) ?? { owned: new Set<string>(), owed: new Set<string>() }; (owed ? x.owed : x.owned).add(input.symbol(r.network, token)); coins.set(k, x); };
    const held = (month: string, location: string) => { const x = coins.get(`${month}|${location}`); return x ? { coins: { owned: [...x.owned].sort(), owed: [...x.owed].sort() } } : {}; };
    // A position keeps the plain Money in and Money out, so that nobody can read an answer there. What a thief got is a loss.
    for (const [x, line] of input.payments ?? []) if (line === 'copied-address' && x.network === r.network) { const { lines } = row(monthOf(x.time), isNetworkId(x.network) ? 'wallet' : exchangeAccount(x.network).id), usd = principal(x); lines['money-out'] = (lines['money-out'] ?? 0) - usd; lines[line] = (lines[line] ?? 0) + usd; }
    for (const x of r.ledger) for (const c of x.changes) coin(monthOf(x.time), c.location, c.token, c.side ?? c.amount, x.time);
    for (const k of r.paid.keys()) { const [month, location] = k.split('|') as [string, string]; if (wanted.has(month)) row(month, location); }
    // The value and the blocks of each position at the month's two ends.
    r.snapshots.slice(0, -1).forEach((start, i) => {
      const month = monthOf(start.time), end = r.snapshots[i + 1]!; if (!wanted.has(month)) return;
      const value = (s: typeof start) => { const v = new Map<string, { usd: number; blocks: Set<string> }>(); for (const [k, amount] of Object.entries(s.holdings)) { const { location, token } = splitKey(k), p = input.prices.price(r.network, token, s.time), x = v.get(location) ?? { usd: 0, blocks: new Set<string>() }; x.usd += amount * (p ?? 0); if (Math.abs(amount * (p ?? 1)) >= 0.01) coin(month, location, token, amount, s.time); x.blocks.add(blockOf(input, r.network, location, token, amount, s.time) ?? 'not described'); v.set(location, x); } return v; };
      const a = value(start), b = value(end);
      for (const location of new Set([...a.keys(), ...b.keys(), ...[...rows.keys()].filter(k => k.startsWith(`${month}|`)).map(k => k.slice(month.length + 1))])) {
        if (location === 'pending') continue;
        const x = row(month, location), opening = a.get(location)?.usd ?? 0, closing = b.get(location)?.usd ?? 0, paidIn = r.paid.get(`${month}|${location}`) ?? 0, lines = rounded(x.lines), loc = input.locations.get(location);
        if (Math.max(Math.abs(opening), Math.abs(closing), Math.abs(paidIn)) < SMALL && !Object.values(lines).some(v => Math.abs(v) >= SMALL)) continue;
        out.push({ month, network: r.network, location, label: location === 'wallet' ? 'Wallet' : loc?.label ?? location, ...held(month, location), protocol: describeHolding({ network: r.network, location, token: '', amount: 1, kind: loc?.kind })?.name ?? loc?.protocol ?? '', blocks: [...new Set([...a.get(location)?.blocks ?? [], ...b.get(location)?.blocks ?? []])].sort(),
          opening: round(opening), closing: round(closing), paidIn: round(paidIn), lines, result: round(statementTotals(x.lines).totalPnl), difference: round(closing - opening - paidIn - x.inside - (isExchangeAccount(location) ? r.joined?.[month] ?? 0 : 0)) });
      }
    });
  }
  return out.sort((x, y) => x.month.localeCompare(y.month) || Math.abs(y.result) - Math.abs(x.result));
}
