import type { HistoryPlace } from '../../src/networks.js';
import { WALLET_MONTHS_VERSION, type HoldingRow, type LedgerFileRow, type MonthRow, type PositionRateRow, type ProtocolUseRow, type SavedExchange, type SavedExchangeParts, type SavedExchangeValue, type TradingAccounts, type WalletMonthsReport } from '../../src/wallet-months.js';
import { describe, type TxDetail } from './tx-detail.js';
import { attributeTrades } from './pnl.js';
import { lossLog } from './loss-log.js';
import { blockOf, buildStatement } from './statement.js';
import { RULES_VERSION, type StatementLine } from '../../src/manifest.js';
import { roughValue } from '../../src/manifest-checks.js';
import { configuredTokenCategory } from '../token-registry.js';
import { principal, type BridgePair } from './bridges.js';
import { unseenPlaces } from './unseen.js';
import type { PriceBook } from './prices.js';
import { monthOf, type LedgerRow, type RebuildResult } from './rebuild.js';
import { ownRateKey, splitKey, type Location } from './types.js';
import config from '../../config/config.json' with { type: 'json' };
const iso = (t: number) => new Date(t * 1000).toISOString();
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
export interface ReportInput {
  address: string; from: number; anchorTime: number; anchorFile: string | null; boundaries: number[];
  results: RebuildResult[]; pairs: BridgePair[]; unmatched: LedgerRow[]; prices: PriceBook;
  locations: Map<string, Location>; symbol: (network: HistoryPlace, token: string) => string;
  notRebuilt: WalletMonthsReport['coverage']['notRebuilt']; rewardsApr?: Map<string, number>; spamRemoved: number; notes: string[];
  /** Per `<network>:<hash>`: sender, contract, method, gas, decoded events (kept in the ledger file). */
  details?: Map<string, TxDetail>;
  /** Spam transactions, left out of the rebuild but listed in the ledger file with their reason. */
  spamRows?: LedgerRow[];
  /** Protocols the wallet used in the window (server/tx-history/protocols.ts). */
  protocols?: ProtocolUseRow[];
  /** Hyperliquid's exchange at month starts (server/tx-history/exchange.ts). */
  exchange?: SavedExchangeValue[]; exchangeParts?: SavedExchangeParts[]; /** The other trading exchanges. */ exchanges?: SavedExchange[]; trading?: TradingAccounts[];
  /** How much of a loan's rate came from borrowing more or less than the month before (server/tx-history/own-borrowing.ts). */
  ownRates?: ReadonlyMap<string, number | null>;
  /** The line of every payment from or to people and exchanges, and what is still to be asked about them (server/tx-history/questions.ts). */
  payments?: Map<LedgerRow, StatementLine>; questions?: WalletMonthsReport['questions'];
  /** A contract's published name, or null. */
  contractName?: (network: HistoryPlace, address: string) => string | null;
  /** Transactions found only because a balance did not add up, and balance changes no transaction was found for. */
  recovered?: number; unidentified?: WalletMonthsReport['coverage']['unidentifiedMoves'];
}
/** The statement line a transaction lands on. Moving money between own places has none: it only costs gas. */
function rowLine(r: LedgerRow, bridged: boolean): StatementLine | 'moved' {
  const worth = Math.abs(r.principalUsd ?? 0) >= 0.01;
  if (bridged) return 'bridge-cost';
  if (r.line === 'money-in' || r.line === 'money-out' || r.line === 'unseen' || r.line === 'copied-address') return worth ? r.line : 'moved';
  if (r.incomplete) return 'not-classified';
  if (r.notes.includes('Liquidation')) return 'liquidation';
  if (r.line === 'option-premium' || r.line === 'option-settlement') return worth ? r.line : 'moved';
  if (r.attack) return 'mev';
  if (r.category === 'Reward') return 'rewards';
  if (r.category === 'Swap') return 'swap-cost';
  if (r.category === 'Failed' || r.category === 'Gas only') return 'gas';
  return worth ? 'swap-cost' : 'moved';
}
/** Builds the Months report and the transaction ledger from the per-network rebuilds. */
export function buildReport(input: ReportInput): { report: WalletMonthsReport; ledger: LedgerFileRow[] } {
  const columns = [...input.boundaries, input.anchorTime], { results } = input;
  const legRole = new Map<LedgerRow, 'out' | 'in'>(); for (const p of input.pairs) { legRole.set(p.out, 'out'); legRole.set(p.in, 'in'); }
  // Money on a bridge at a month start belongs to the wallet: add it to the sending network. The last value has everything that
  // arrived until then, so what arrived in that very second is no longer on its way.
  const inTransit = (t: number, network: HistoryPlace) => input.pairs.filter(p => p.out.network === network && p.out.time < t && (t === input.anchorTime ? t < p.in.time : t <= p.in.time)).reduce((s, p) => s - principal(p.out), 0);
  const nvAt = (r: RebuildResult, t: number) => r.snapshots.find(s => s.time === t)?.valueUsd ?? 0;
  const netValueByChain = results.map(r => ({ network: r.network, values: columns.map(t => round(nvAt(r, t) + inTransit(t, r.network))), other: columns.map(t => { const s = r.snapshots.find(x => x.time === t); return round((s?.holdings[`${r.network}|pending|usd`] ?? 0) + inTransit(t, r.network)); }) }));
  const sumJoined = (month: string) => results.reduce((s, r) => s + (r.joined?.[month] ?? 0), 0);
  const total = (i: number) => netValueByChain.reduce((s, c) => s + c.values[i]!, 0);
  const months: MonthRow[] = [];
  const trades = attributeTrades(results, input.pairs);
  const pools = new Map<string, number>();
  for (let i = 0; i < columns.length - 1; i++) {
    const a = columns[i]!, b = columns[i + 1]!, m = monthOf(a), days = (b - a) / 86_400, partial = i === columns.length - 2 && monthOf(b - 1) === m && new Date(b * 1000).getUTCDate() !== 1;
    const sum = (f: (x: RebuildResult['months'][string]) => number) => results.reduce((s, r) => s + (r.months[m] ? f(r.months[m]!) : 0), 0);
    // Remove each leg from external capital in its own month. Only the net
    // settlement difference belongs to income, once, on arrival.
    let bridgeCosts = 0, internal = 0, internalVolume = 0, deposits = 0, withdrawals = 0;
    for (const pair of input.pairs) {
      if (monthOf(pair.out.time) === m) {
        internal += principal(pair.out);
        internalVolume -= principal(pair.out);
      }
      if (monthOf(pair.in.time) === m) {
        internal += principal(pair.in);
        bridgeCosts += principal(pair.out) + principal(pair.in);
      }
    }
    let closedPools = 0, poolChange = 0;
    for (const result of results) {
      for (const row of result.ledger) {
        if (monthOf(row.time) !== m || legRole.has(row) || row.incomplete || !['Bridge', 'Transfer in', 'Transfer out'].includes(row.category)) continue;
        deposits += Math.max(0, principal(row));
        withdrawals += Math.min(0, principal(row));
      }
      for (const pool of result.months[m]?.poolAdjustments ?? []) {
        const key = `${result.network}:${pool.location}`;
        poolChange += pool.change;
        const accrued = (pools.get(key) ?? 0) + pool.change;
        if (pool.closed) closedPools += accrued;
        pools.set(key, pool.closed ? 0 : accrued);
      }
    }
    const liquidation = sum(x => x.liquidationUsd), gas = sum(x => x.gas);
    const income = { interestEarned: sum(x => x.interestEarned), interestPaid: sum(x => x.interestPaid), savingsYield: sum(x => x.savingsYield), rewards: sum(x => x.rewards + (x.smartVault ?? 0)), swapsAndGas: sum(x => x.swaps + x.gas) + liquidation, bridgeCosts, total: 0 };
    income.total = income.interestEarned + income.interestPaid + income.savingsYield + income.rewards + income.swapsAndGas + income.bridgeCosts;
    const moneyInOut = sum(x => x.moneyInOut) - internal, market = sum(x => x.market + x.fixed), start = total(i), end = total(i + 1);
    // The legacy income/market view and the new P&L view partition the same total.
    const operatingIncome = income.interestEarned + income.savingsYield + sum(x => x.rewards);
    const operatingExpenses = income.interestPaid + gas + bridgeCosts;
    const netOperating = operatingIncome + operatingExpenses;
    const released = trades.byMonth.get(m) ?? 0;
    const execution = income.swapsAndGas - gas - liquidation + sum(x => x.smartVault) - poolChange;
    const realized = execution + released + liquidation + closedPools;
    const openPools = poolChange - closedPools;
    const unrealized = market - released + openPools;
    const pnl = { operatingIncome, operatingExpenses, netOperating, gas, execution, liquidation, released,
      closedPools, openPools, realized, unrealized, total: netOperating + realized + unrealized,
      deposits, withdrawals, internalVolume, unresolved: sum(x => x.unresolved) };
    const joined = sumJoined(m), base = start + moneyInOut / 2;
    const exp = results.reduce((s, r) => { const e = r.expected[m]; return e ? s + e.supply + e.borrow + e.yield : s; }, 0);
    const hasExp = results.some(r => r.expected[m]);
    const counts: Record<string, number> = {}; for (const r of results) for (const [k, v] of Object.entries(r.months[m]?.counts ?? {})) counts[k] = (counts[k] ?? 0) + v;
    months.push({
      month: m, days: round(days, 2), partial, netValueStart: round(start), netValueEnd: round(end), moneyInOut: round(moneyInOut), market: round(market),
      income: Object.fromEntries(Object.entries(income).map(([k, v]) => [k, round(v)])) as unknown as MonthRow['income'],
      unexplained: round(end - start - moneyInOut - market - income.total - joined), ...(joined ? { valuationAdjustment: round(joined) } : {}), aprPct: base > 0 ? round(income.total * 365 / days / base * 100) : null,
      expected: hasExp ? round(exp * days / 365) : null, earnedFromRates: round(income.interestEarned + income.interestPaid + income.savingsYield),
      pnl: Object.fromEntries(Object.entries(pnl).map(([k, v]) => [k, round(v)])) as unknown as typeof pnl,
      counts, liquidations: sum(x => x.liquidations),
    });
  }
  const describing = { prices: input.prices, locations: input.locations, symbol: input.symbol, category: configuredTokenCategory };
  const unsure = new Set([...input.exchange ?? [], ...(input.exchanges ?? []).flatMap(x => x.values)].filter(roughValue).map(v => Date.parse(v.time) / 1000));
  const statement = buildStatement({ ...describing, results, pairs: input.pairs, ...(input.payments ? { payments: input.payments } : {}), months: months.map((m, i) => ({ month: m.month, opening: total(i), closing: total(i + 1), end: columns[i + 1]!, joined: input.exchanges?.flatMap(x => { const usd = results.find(r => r.network === x.place)?.joined?.[m.month], first = x.readings?.[0]; return usd && first ? [{ time: Date.parse(first.time) / 1000, usd }] : []; }) ?? [], estimated: unsure.has(columns[i]!) || unsure.has(columns[i + 1]!) })) });
  // Holdings at each month start, per position and token.
  const rows = new Map<string, HoldingRow>();
  for (const r of results) columns.forEach((t, ci) => {
    const s = r.snapshots.find(x => x.time === t); if (!s) return;
    for (const [k, v] of Object.entries(s.holdings)) {
      const { location, token } = splitKey(k); if (location === 'pending') continue;
      const row = rows.get(k) ?? { network: r.network, location, label: location === 'wallet' ? 'Wallet' : input.locations.get(location)?.label ?? location, token, symbol: input.symbol(r.network, token), amounts: columns.map(() => null), usd: columns.map(() => null) };
      const p = input.prices.price(r.network, token, t);
      row.amounts[ci] = v; row.usd[ci] = p === null ? null : round(v * p); rows.set(k, row);
    }
  });
  const holdings = [...rows.values()].filter(r => r.usd.some(u => u !== null && Math.abs(u) >= 1) || r.usd.some(u => u === null && r.amounts.some(a => a)));
  // Rates by position and month.
  const groups = new Map<string, { month: string; network: HistoryPlace; location: string; parts: RebuildResult['usage'] }>();
  for (const r of results) for (const u of r.usage) { const k = `${u.month}|${u.network}|${u.location}`; const g = groups.get(k) ?? { month: u.month, network: u.network, location: u.location, parts: [] }; g.parts.push(u); groups.set(k, g); }
  const monthSeconds = new Map(months.map(m => [m.month, m.days * 86_400]));
  const positionRates: PositionRateRow[] = [];
  for (const g of groups.values()) {
    const secs = monthSeconds.get(g.month); if (!secs) continue;
    const sup = g.parts.filter(p => p.usdSeconds > 0), bor = g.parts.filter(p => p.usdSeconds < 0);
    const S = sup.reduce((s, p) => s + p.usdSeconds, 0) / secs, B = -bor.reduce((s, p) => s + p.usdSeconds, 0) / secs;
    if (S < config.manifest.ratesFromUsd && B < config.manifest.ratesFromUsd) continue;
    const apr = (p: RebuildResult['usage'][number]) => p.usdSeconds ? Math.abs(p.earnedUsd) / (Math.abs(p.usdSeconds) / 31_536_000) * 100 : 0;
    const supplyApr = S ? sup.reduce((s, p) => s + p.earnedUsd, 0) / (S * secs / 31_536_000) * 100 : null;
    const borrowApr = B ? -bor.reduce((s, p) => s + p.earnedUsd, 0) / (B * secs / 31_536_000) * 100 : null;
    const net = g.parts.reduce((s, p) => s + p.earnedUsd, 0), equity = S - B, loc = input.locations.get(g.location);
    // Merkl campaign APR is known from the latest saved check only, so it is attached to the latest month.
    const rewards = g.month === monthOf(input.anchorTime) ? input.rewardsApr?.get(`${g.network}|${g.location}`) ?? null : null;
    const netWith = net + (rewards ?? 0) / 100 * S * secs / 31_536_000;
    positionRates.push({
      month: g.month, network: g.network, location: g.location, label: loc?.label ?? g.location, kind: loc?.kind ?? 'lending', suppliedUsd: round(S), borrowedUsd: round(B),
      supplyApr: supplyApr === null ? null : round(supplyApr), borrowApr: borrowApr === null ? null : round(borrowApr), rewardsApr: rewards === null ? null : round(rewards),
      margin: supplyApr !== null && borrowApr !== null ? round(supplyApr + (rewards ?? 0) - borrowApr) : null, netApr: equity > 500 ? round(netWith * 31_536_000 / secs / equity * 100) : null, netUsd: round(netWith),
      excludingRewards: rewards === null ? undefined : { margin: supplyApr !== null && borrowApr !== null ? round(supplyApr - borrowApr) : null, netApr: equity > 500 ? round(net * 31_536_000 / secs / equity * 100) : null, netUsd: round(net) },
      assets: g.parts.map(p => { const own = p.usdSeconds < 0 ? input.ownRates?.get(ownRateKey(g.month, g.network, g.location, p.token)) : undefined; return { symbol: input.symbol(g.network, p.token), side: p.usdSeconds > 0 ? 'supply' as const : 'borrow' as const, usd: round(Math.abs(p.usdSeconds) / secs), apr: round(apr(p)), ...(p.usdSeconds < 0 ? { paidUsd: round(-p.earnedUsd) } : {}), ...(own === undefined ? {} : { ownRate: own === null ? null : round(own * 100) }) }; }).sort((x, y) => y.usd - x.usd),
    });
  }
  positionRates.sort((a, b) => a.month.localeCompare(b.month) || b.suppliedUsd - a.suppliedUsd);
  const allLedger = results.flatMap(r => r.ledger).filter(r => r.time >= input.from);
  const byCategory: Record<string, number> = {}, byNetwork: Record<string, number> = {};
  const spamRows = (input.spamRows ?? []).filter(r => r.time >= input.from);
  const label = (l: string) => l === 'wallet' ? 'Wallet' : input.locations.get(l)?.label ?? l;
  // The sentence leaves out the gas the wallet paid (it is in gasFee).
  const sentence = (r: LedgerRow, kind = true) => {
    const role = legRole.get(r), d = input.details?.get(`${r.network}:${r.hash}`);
    return describe(!kind ? '' : role ? `Internal move (bridge ${role})` : r.category, r.changes.filter(c => Math.abs(c.amount) > 1e-9).map(c => ({ label: label(c.location), symbol: input.symbol(r.network, c.token), wallet: c.location === 'wallet', amount: c.location === 'wallet' && c.token === 'native' && d ? c.amount + d.gasFee : c.amount })).filter(c => Math.abs(c.amount) > 1e-12), r.notes);
  };
  const ledger: LedgerFileRow[] = [...allLedger, ...spamRows].sort((a, b) => b.time - a.time).map(r => {
    const role = legRole.get(r), category = role ? `Internal move (bridge ${role})` : r.category, d = input.details?.get(`${r.network}:${r.hash}`);
    if (category !== 'Spam') { byCategory[category] = (byCategory[category] ?? 0) + 1; byNetwork[r.network] = (byNetwork[r.network] ?? 0) + 1; }
    const changes = r.changes.filter(c => Math.abs(c.amount) > 1e-9);
    return {
      ...(trades.realized.has(r) ? { realizedUsd: round(principal(r) + trades.realized.get(r)!) } : {}),
      ...(r.incomplete ? { incomplete: true } : {}),
      ...(r.gasUsd ? { gasUsd: round(r.gasUsd) } : {}),
      time: iso(r.time), network: r.network, hash: r.hash, category, valueUsd: round(r.valueUsd),
      changes: changes.map(c => `${label(c.location)}: ${input.symbol(r.network, c.token)} ${c.amount > 0 ? '+' : ''}${Number(c.amount.toPrecision(6))}`).join('; '), notes: r.notes.join('; '),
      description: sentence(r),
      tokens: changes.map(c => ({ location: c.location, label: label(c.location), token: c.token, symbol: input.symbol(r.network, c.token), amount: c.amount, ...(category === 'Spam' ? {} : { block: blockOf(describing, r.network, c.location, c.token, c.side ?? c.amount, r.time) }) })),
      ...(category === 'Spam' ? {} : { line: rowLine(r, !!role) }),
      ...(r.attack ? { attack: { ...r.attack, usd: round(r.attack.usd) } } : {}), ...(r.allowed !== undefined ? { allowedPercent: Number((r.allowed * 100).toPrecision(3)) } : {}),
      ...(r.bridgeGuid ? { bridgeGuid: r.bridgeGuid } : {}), ...(r.otherNetwork ? { otherNetwork: r.otherNetwork } : {}),
      ...(d ? { block: d.block, from: d.from, to: d.to, method: d.method, gasFee: d.gasFee, status: d.status, events: d.events, counterparties: d.counterparties } : {}),
    };
  });
  const byMethod: Record<string, number> = {}; for (const p of input.pairs) byMethod[p.how] = (byMethod[p.how] ?? 0) + 1;
  const report: WalletMonthsReport = {
    version: WALLET_MONTHS_VERSION, address: input.address.toLowerCase(), generatedAt: new Date().toISOString(), from: iso(input.from), to: iso(input.anchorTime),
    losses: lossLog(allLedger, input.pairs, r => sentence(r, false), new Map(statement.months.map(m => [m.month, m.opening]))),
    rules: RULES_VERSION, statement: statement.months, positionStatements: statement.positions, unseen: unseenPlaces(allLedger, input.pairs, input.contractName ?? (() => null)),
    anchor: { savedAt: iso(input.anchorTime), file: input.anchorFile }, networks: results.map(r => r.network), columns: columns.map(iso), netValueByChain, ...(input.exchange ? { exchange: input.exchange } : {}), ...(input.exchangeParts?.length ? { exchangeParts: input.exchangeParts } : {}), ...(input.exchanges?.length ? { exchanges: input.exchanges } : {}), ...(input.trading?.length ? { trading: input.trading } : {}), months, holdings, positionRates,
    ...(input.protocols ? { protocols: input.protocols } : {}), ...(input.questions ? { questions: input.questions } : {}),
    transactions: { total: ledger.filter(r => r.category !== 'Spam').length, byCategory, spamRemoved: input.spamRemoved, byNetwork },
    bridges: { pairs: input.pairs.length, byMethod, costUsd: round(input.pairs.reduce((s, p) => s + principal(p.out) + principal(p.in), 0)), unmatched: input.unmatched.filter(r => r.time >= input.from).map(r => ({ network: r.network, hash: r.hash, time: iso(r.time), valueUsd: round(r.valueUsd) })) },
    coverage: {
      notRebuilt: input.notRebuilt, priceGaps: input.prices.gaps.map(g => ({ token: g.token, from: iso(g.from), to: iso(g.to), filledWith: g.filledWith })), rateSources: input.prices.rateSources,
      unmodeledRates: [...new Set(results.flatMap(r => Object.keys(r.unmodeledRates)))], unpricedTokens: [...new Set(results.flatMap(r => r.unpricedTokens.map(t => `${r.network}:${t}`)))],
      nativeCheck: Object.fromEntries(results.map(r => [r.network, round(Object.values(r.months).reduce((s, m) => s + m.nativeCheck, 0))])), notes: input.notes,
      measured: { read: results.reduce((s, r) => s + r.measured.read, 0), failed: results.reduce((s, r) => s + r.measured.failed, 0) },
      gaps: results.flatMap(r => r.gaps).filter(g => g.usd === null || Math.abs(g.usd) >= config.manifest.minimumGapUsd).sort((a, b) => Math.abs(b.usd ?? 0) - Math.abs(a.usd ?? 0))
        .map(g => ({ month: monthOf(g.time), network: g.network, location: g.location, label: g.location === 'wallet' ? 'Wallet' : input.locations.get(g.location)?.label ?? g.location, token: g.token, symbol: input.symbol(g.network, g.token), amount: g.amount, usd: g.usd === null ? null : round(g.usd) })),
      recoveredTransactions: input.recovered ?? 0, unidentifiedMoves: input.unidentified ?? [],
    },
  };
  return { report, ledger };
}
