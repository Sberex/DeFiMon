import parameters from '../config/config.json' with { type: 'json' };
import type { ExitSummary } from './exits';
import { dayText as lastDay, daysLeft, hasEnded } from './fixed-term';
import { dateText, dayText, money } from './history-format';
import { closingOnlyPlaces, periodStatement, roughAt, roughNames } from './history-period';
import { funding, STATEMENT_LINES, TRADE_LINES, type StatementLine } from './manifest';
import { betsUsd, daysText, LOSSES, RISK_RATES, afterFall, forcedSaleAt, isCrypto, cashBacked, loanRoom, totalFall, type LossSummary, type Piece } from './losses';
import { exchangeCompanies, exchangeNames } from './exchanges';
import { riskNames } from './components/institutional/position-rows';
import { networkNames } from './networks';
import { raisedText } from './risk-outlook';
import type { Portfolio, Risk } from './types';
import { allPools } from './uniswap';
import type { WalletMonthsReport } from './wallet-months';
/**
 * Simple view (DeFiMon Manifest, "What people see"): four questions in plain words. It adds no figure of its own. Every
 * number comes from the statement on History, or from the loss view and the exit check on Risk assessment.
 */
export const whole = (n: number) => money(Math.round(n) || 0).replace(/\.00$/, ''), signed = (n: number) => `${n > 0 ? '+' : ''}${whole(n)}`;
/** Averages come from rough chances, so they are rounded to two figures. */
export const about = (n: number) => whole(Math.abs(n) < 1000 ? Math.round(n / 10) * 10 : Number(n.toPrecision(2)));
export const share = (part: number) => { const p = part * 100; return p > 0 && p < 1 ? 'under 1%' : `${Math.round(p)}%`; };
const coins = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 1 ? 2 : 4 });
const small = (part: number) => { const p = part * 100; return p >= 10 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`; };
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
const sum = <T,>(all: T[], f: (x: T) => number) => all.reduce((s, x) => s + f(x), 0);
/** A plain name, the exact term for the Expert words switch, and the amount. */
export interface Line { name: string; term: string; usd: number; note?: string }

/** What changed over the last months, up to a year, and what the money earned. */
export interface Past { from: string; to: string; days: number; opening: number; closing: number; why: Line[]; earned: number; costs: number; keep: number; rewards: number; /** You keep, for a whole year at this pace. Null when the time is too short to say. */ aYear: number | null; /** Value of places without a history, counted in `closing` only. */ apart: { usd: number; where: string } | null;
  /** Questions about addresses that are open this month. */ questions: number; /** Trading exchanges in this history. */ exchanges: string[]; /** Part of what you keep. It can turn around, so no year is counted from it. */ funding: number; /** What exchanges held at the start, when that is an estimate. */ rough: { names: string; low: number; high: number } | null }
const MOST_MONTHS = parameters.simpleView.mostMonths, LEAST_DAYS = parameters.simpleView.minimumDays;
export function past(report: WalletMonthsReport): Past | null {
  const all = report.statement ?? []; if (!all.length || report.columns.length !== all.length + 1) return null;
  const months = all.slice(-MOST_MONTHS), columns = report.columns.slice(-months.length - 1), p = periodStatement(months, columns), t = p.totals, rough = roughAt(report, columns[0]);
  // The rebuilt value differs a little from Wallet overview's. Nobody can say why, so it is not explained either.
  const unknown = p.adjustment + p.rounding, into = p.unclassifiedIn + (p.lines['unexplained-in'] ?? 0) + Math.max(0, unknown), out = p.unclassifiedOut + (p.lines['unexplained-out'] ?? 0) + Math.min(0, unknown);
  const both = (group: string) => { const all = (Object.keys(STATEMENT_LINES) as StatementLine[]).filter(l => STATEMENT_LINES[l].group === group).map(l => p.lines[l] ?? 0), up = sum(all, n => Math.max(0, n)), down = sum(all, n => Math.min(0, n)); return up && down ? { note: `${signed(up)} in, ${signed(down)} out` } : {}; };
  const exchanges = [...report.exchange ? ['Hyperliquid'] : [], ...new Set((report.exchanges ?? []).filter(x => x.values.length).map(x => exchangeCompanies[x.place]))], traded = TRADE_LINES.some(l => p.lines[l]), estimate = rough ? { note: 'An estimate, like the value it starts from' } : {}, on = exchanges.length > 1 ? 'trading exchanges' : exchanges[0] ?? 'trading exchanges';
  const lines: Line[] = [
    { name: t.netOperating < 0 ? 'Costs, after what it earned' : 'Earned, after costs', term: 'Net operating income', usd: t.netOperating },
    { name: traded ? 'Prices, sales and trades' : 'Prices and sales', term: 'Realized and unrealized result', usd: t.realized + t.unrealized, ...(p.lines['open-trades'] ? estimate : {}) },
    { name: traded ? `Other result on ${on}` : `${t.exchange < 0 ? 'Lost' : 'Made'} on ${on}`, term: traded ? 'Vaults, pools, stakes and coins there' : 'Trading, funding, lending and vaults in one figure', usd: t.exchange, ...(t.exchange ? estimate : {}) },
    { name: t.external < 0 ? 'You moved out' : 'You moved in', term: 'External capital', usd: t.external, ...both('external') },
    { name: 'Moved where DeFiMon can’t look', term: 'Unknown contracts and networks', usd: t.unseen },
    { name: 'Not explained yet', term: 'Not classified', usd: into + out, ...(into >= 1 && out <= -1 ? { note: `${signed(into)} and ${signed(out)}` } : {}) },
  ];
  return { from: columns[0]!, to: columns.at(-1)!, days: p.days, opening: p.opening, closing: p.closing, why: lines.filter((l, i) => i < 2 || Math.abs(l.usd) >= 1 || l.note),
    earned: t.operatingIncome, costs: -t.operatingExpenses, keep: t.netOperating, rewards: p.lines.rewards ?? 0, aYear: p.days >= LEAST_DAYS ? (t.netOperating - funding(p.lines)) * 365 / p.days : null, apart: Math.abs(p.closingOnly) >= 1 ? { usd: p.closingOnly, where: list(closingOnlyPlaces(report)) } : null,
    questions: report.questions?.now ?? 0, exchanges, funding: funding(p.lines), rough: rough && { names: roughNames(rough), low: rough.lowUsd, high: rough.highUsd } };
}
export const change = (p: Past) => { const d = p.closing - (p.apart?.usd ?? 0) - p.opening; return `${d < 0 ? 'Down' : 'Up'} ${p.rough ? 'about ' : ''}${whole(Math.abs(d))} from ${dateText(p.from)} to ${dayText(p.to)}`; };
/** What the change leaves out: money in places whose earlier value is not known. */
export const leftOut = (p: Past) => p.apart ? `${whole(p.apart.usd)} on ${p.apart.where} has no history yet, so it is not in this change.` : '';
/** Why the change is only roughly known. */
export const roughStart = (p: Past) => p.rough ? `What you had on ${p.rough.names} on ${dayText(p.from)} is an estimate, between ${whole(p.rough.low)} and ${whole(p.rough.high)}.` : '';
/** Is the income worth the risk? Compared with what broken coins and hacks cost on average. */
export function worth(aYear: number, usualLoss: number): string {
  if (aYear < 0) return 'Right now it costs more than it earns.';
  if (aYear === 0) return 'Right now it earns nothing.';
  const risk = `Hacks and failing coins would cost about ${about(usualLoss)} a year on average.`;
  if (usualLoss < 10) return '';
  return aYear < usualLoss ? `${risk} That is more than you keep, so the income doesn’t pay for the risk.` : aYear < usualLoss * 1.5 ? `${risk} So the income only just pays for the risk.` : risk;
}

/** What a year at this pace leaves, whether that pays for the risk (`usualLoss`, null when that can't be said), and what is not in it. */
export const yearText = (p: Past, usualLoss: number | null) => p.aYear === null ? '' : [p.aYear > 0 && `At this pace you keep about ${about(p.aYear)} a year${p.rewards >= 1 && p.keep > 0 ? `, and ${p.keep - p.funding - p.rewards > 0 ? about((p.keep - p.funding - p.rewards) * 365 / p.days) : 'nothing'} without rewards` : ''}.`, Math.abs(p.funding) >= 1 && `The ${whole(Math.abs(p.funding))} of funding you ${p.funding > 0 ? 'received' : 'paid'} is not in it, because it can turn around at any time.`, usualLoss !== null && worth(p.aYear, usualLoss)].filter(Boolean).join(' ');
export const notInEarned = (p: Past, exchanges: string[]) => { const absent = exchanges.filter(e => !p.exchanges.includes(e)); return `${absent.length ? `${list(absent)} ${absent.length > 1 ? 'are' : 'is'} not in the history yet. ` : ''}${p.exchanges.length ? `What trades on ${list(p.exchanges)} made or lost and price changes` : 'Price changes'} are not in here. They are under “Why it changed”.`; };
/** Today's rates know loans and savings only. A pool has no rate for tomorrow, so it is said where its result is. */
export const notInRates = (exchanges: string[], pools: boolean) => [exchanges.length > 0 && `What ${list(exchanges)} ${exchanges.length > 1 ? 'pay or cost' : 'pays or costs'} is not in here.`, pools && 'What your pools made or lost with fees and prices is not in here. It is on Wallet overview.'].filter(Boolean).join(' ');
/** Rewards come from outside the lender or pool, so they are named apart. `usd` is what they bring in a month. */
export const rewardsNote = (usd: number) => usd >= 10 ? `About ${about(usd)} of it is extra rewards, which can change or stop at any time.` : '';
/** Said only when today's value is well away from the last one in the history. */
export const sinceHistory = (p: Past, netValue: number | null) => netValue !== null && Math.abs(netValue - p.closing) > Math.max(100, netValue / 100) ? `At the last history update it was ${whole(p.closing)}.` : '';

export interface Danger { id: 'prices' | 'issuer' | 'stuck' | 'ends' | 'loans' | 'trades'; title: string; usd: number; lead: string; text: string; help: string; term: string }
/** The fall of what backs a loan, against what is owed, that starts a forced sale. */
export const roomOf = (p: Pick<Piece, 'healthFactor' | 'debt' | 'band' | 'debtLimit'>) => !p.debt || p.debtLimit ? null : p.band ? Math.max(0, p.band.start) : p.healthFactor === null ? null : Math.max(0, 1 - 1 / p.healthFactor);
const LITTLE_ROOM = parameters.simpleView.littleRoomPercent / 100, MOST_DANGERS = 3;
/** What is too small to speak about: under $1,000, or under 1% of what you have. */
const least = (s: Pick<LossSummary, 'netValue'>) => Math.max(LOSSES.minimumUsd, s.netValue / 100);
/** Pools worth speaking about, or of an unknown value. */
export function largePools(portfolio: Pick<Portfolio, 'uniswap' | 'liquidity'>, netValue: number | null): boolean {
  const values = allPools(portfolio).flatMap(r => r.positions.map(p => p.netValueUsd));
  return values.includes(null) || sum(values, v => v ?? 0) >= least({ netValue: netValue ?? 0 });
}
/** What it is, by its coins: a market's own name says nothing to a person. The exact name comes with the expert words. */
export function plainName(p: Piece): string {
  if (p.puts?.length) { const [first] = p.puts; return `${p.kind === 'option' ? 'A promise' : 'Share of a vault that promised'} to buy ${first!.symbol} at ${whole(first!.strike)}`; }
  const total = sum(p.coins, c => c.usd), by = new Map<string, number>(); for (const c of p.coins) by.set(c.coin, (by.get(c.coin) ?? 0) + c.usd);
  const large = [...by].sort((a, b) => b[1] - a[1]).filter(([, usd]) => usd >= total / 20).map(([coin]) => coin), names = large.length > 3 ? `${large.slice(0, 3).join(', ')} and ${large.length - 3} more` : list(large) || p.label;
  if (p.kind === 'trading') return `Trading with ${names}`;
  if (p.pooled) return `${p.pooled.coin} in a pool that borrows`;
  return p.debt > 0 ? `${names}, borrowed against` : p.kind === 'pool' ? `Pool share with ${names}` : p.kind === 'option' ? p.label : p.coins.some(c => c.yieldOnly) ? `Bought yield of ${names}` : names;
}
/** Your own money in coins that can't be dollars within seven days, by piece. What could not be tested is left out. */
function stuck(all: Piece[], exits: ExitSummary | null) {
  const late = new Map((exits?.exits ?? []).filter(e => e.verdict !== 'unknown' && e.usd > 0).map(e => [`${networkNames[e.network]}:${e.token.toLowerCase()}`, Math.max(0, e.usd - (e.week ?? 0)) / e.usd]));
  return all.map(p => {
    if (p.pooled) return { usd: p.pooled.way.refused ? Math.max(0, p.own) : 0, coins: [`${p.pooled.coin} in ${p.protocol}`] };
    const parts = p.tokens.map((t, i) => ({ part: late.get(`${p.chain}:${t.toLowerCase()}`) ?? 0, usd: p.tokens.length === 1 ? p.owned : p.coins[i]?.usd ?? 0, coin: p.tokens.length === 1 ? p.coins.map(c => c.coin) : [p.coins[i]?.coin ?? ''] })).filter(x => x.part * 100 > parameters.simpleView.stuckPercent);
    return { usd: Math.min(Math.max(0, p.own), sum(parts, x => x.part * x.usd)), coins: parts.flatMap(x => x.coin) };
  });
}
/** At most three, the largest first. They can overlap, so they are never added up. */
export function dangers(s: LossSummary, exits: ExitSummary | null): Danger[] {
  const all = s.pieces.map(r => r.piece), out: Danger[] = [], /** Loans that another danger speaks about already. */ told = new Set<Piece>(), of = (usd: number) => `It is ${share(usd / s.netValue)} of what you have.`;
  const held = sum(all, p => sum(p.coins, c => isCrypto(c) ? c.usd : 0) + Math.max(0, betsUsd(p, isCrypto))), backed = all.filter(p => p.debt > 0 && p.coins.some(isCrypto)), fixed = sum(backed, p => sum(p.owed, c => isCrypto(c) ? 0 : c.usd)), sale = forcedSaleAt(all, isCrypto), inPools = sum(all, p => p.pooled ? sum(p.owed, c => c.usd) : 0);
  out.push({ id: 'prices', title: 'Crypto prices fall', usd: s.badMonth.loss, lead: `You could lose this in a bad month. ${of(s.badMonth.loss)}`, term: `Market risk. Stress loss: ${s.badMonth.detail}`,
    text: inPools >= LOSSES.minimumUsd ? `You hold ${whole(held)} in coins that move with crypto. Against them are ${whole(inPools)} of loans that pools took for you${fixed >= LOSSES.minimumUsd ? ` and ${whole(fixed)} of your own loans` : ''}. When prices fall, the loans stay the same and the loss is yours.` : fixed >= LOSSES.minimumUsd ? `You hold ${whole(held)} in coins that move with crypto, with ${whole(fixed)} of loans against them. When prices fall, the loans stay the same and the loss is yours.` : `You hold ${whole(held)} in coins that move with crypto.`,
    help: fixed >= LOSSES.minimumUsd ? `Repay part of the loans, or hold less crypto.${sale ? ` The first forced sale starts after a fall of ${small(sale.fall)}.` : ''}` : 'Keep money you need soon in dollars instead of crypto.' });
  const issuer = [...s.issuers].filter(i => i.ifBreaks > 0 && (i.overLimit || !cashBacked({ coin: '', issuer: i.name, backing: i.backing, moves: 'stable' }))).sort((a, b) => b.ifBreaks - a.ifBreaks)[0], limit = LOSSES.limits.oneIssuerPercent;
  if (issuer) {
    const coins = list(issuer.coins), many = issuer.coins.length > 1, over = issuer.overLimit, against = all.filter(p => p.debt > 0 && p.own >= LOSSES.minimumUsd && p.coins.length > 0 && p.coins.every(c => (c.issuer ?? c.coin) === issuer.name)), near = against.map(p => roomOf(p)).filter(r => r !== null).sort((a, b) => a - b)[0];
    for (const p of against) told.add(p);
    out.push({ id: 'issuer', title: over ? 'Too much with one company' : `${coins} ${many ? 'lose' : 'loses'} value`, usd: issuer.ifBreaks, lead: `You could lose this if ${coins} ${many ? 'fail' : 'fails'}. ${of(issuer.ifBreaks)}`,
      term: `${over ? 'Concentration risk' : 'Depeg risk'}. Issuer ${issuer.name}, ${share(issuer.share)} of net value`,
      text: `${share(issuer.share).replace(/^u/, 'U')} of your money is with ${issuer.name}, through ${coins}. When such a coin fails, about ${100 - RISK_RATES.coinBreak.lostPercent}% of its value is left on average.${near !== undefined ? ` You also borrowed against ${coins}: a forced sale starts after a fall of ${small(near)}.` : ''}`,
      help: over ? `Spread the money over more companies. Moving about ${about(issuer.own - limit / 100 * s.netValue)} would bring ${issuer.name} down to ${limit}%.` : `Hold less of ${coins}${against.length ? ', or repay part of the loans against it' : ''}.` });
  }
  const late = stuck(all, exits), lateUsd = sum(late, x => x.usd), lateCoins = [...new Set(late.filter(x => x.usd >= LOSSES.minimumUsd).sort((a, b) => b.usd - a.usd).flatMap(x => x.coins))];
  if (lateCoins.length) out.push({ id: 'stuck', title: 'Hard to sell in a hurry', usd: lateUsd, lead: `This much could get stuck. ${of(lateUsd)}`, term: 'Liquidity risk',
    text: `DeFiMon tested your whole amount today. ${list(lateCoins.slice(0, 3))}${lateCoins.length > 3 ? ` and ${lateCoins.length - 3} more` : ''} can’t all be turned into dollars within 7 days.`, help: 'Find out how each company pays out, and how long it takes, before you add more.' });
  const ending = all.filter(p => p.term?.kind === 'loan' && p.own >= LOSSES.minimumUsd && daysLeft(p.term) < LOSSES.limits.daysToReact).sort((a, b) => a.term!.endsAt - b.term!.endsAt);
  if (ending.length) {
    const [first] = ending, one = ending.length === 1, over = hasEnded(first!.term!), day = lastDay(first!.term!.endsAt); for (const p of ending) told.add(p);
    out.push({ id: 'ends', title: one ? over ? 'A loan is overdue' : 'A loan has to be paid back soon' : `${ending.length} loans have to be paid back soon`, usd: sum(ending, p => p.own), lead: `The most you can lose here. ${of(sum(ending, p => p.own))}`, term: `Refinancing risk. ${ending.map(p => p.label).join('; ')}`,
      text: `${one ? 'You' : 'On the first one you'} ${over ? 'owed' : 'owe'} ${whole(first!.debt)}, due on ${day}. ${over ? 'Anybody can close the loan now and take more of your coins than you owe.' : 'After that day anybody can close the loan and take more of your coins than you owe.'}`, help: 'Pay it back, or take a new loan that ends later and pay this one with it.' });
  }
  const tight = all.filter(p => !told.has(p) && p.debt > 0 && p.own >= LOSSES.minimumUsd).map(p => ({ p, room: roomOf(p), days: loanRoom(p).days })).filter(l => l.room !== null && (l.room <= LITTLE_ROOM || l.days !== null && l.days < LOSSES.limits.daysToReact)).sort((a, b) => a.room! - b.room!);
  if (tight.length) {
    const usd = sum(tight, l => l.p.own), one = tight.length === 1, first = tight[0]!, days = tight.flatMap(l => l.days === null ? [] : [l.days]).sort((a, b) => a - b)[0], hf = tight.flatMap(l => l.p.healthFactor ?? []), lo = Math.min(...hf).toFixed(4), hi = Math.max(...hf).toFixed(4);
    out.push({ id: 'loans', title: one ? 'One loan has little room' : `${tight.length} loans have little room`, usd, lead: `The most you can lose here. ${of(usd)}`, term: `Liquidation and interest rate risk.${hf.length ? ` Health factor ${lo === hi ? lo : `${lo} to ${hi}`}` : ''}`,
      text: first.room === 0 ? `The lender can sell the coins behind ${first.p.label} now.` : `If the coins behind ${one ? 'it' : 'the tightest one'} fall ${small(first.room!)} against what you borrowed, a forced sale starts.${days !== undefined && days < LOSSES.limits.daysToReact ? ` If the ${one ? 'pool it is' : 'pools they are'} borrowed from ${one ? 'runs empty and stays' : 'run empty and stay'} empty, interest alone brings ${one ? 'a' : 'the first'} forced sale after ${daysText(days).toLowerCase()}.` : ''}`,
      help: one ? 'Repay part of it.' : `Repay part of them. Start with ${plainName(first.p)} (${first.p.protocol}, ${first.p.chain}), which has the least room.` });
  }
  const near = s.accounts.filter(a => (a.label === 'watch' || a.label === 'high' || a.label === 'liquidatable') && a.longs + a.shorts > 0 && a.own >= LOSSES.minimumUsd).sort((a, b) => Math.min(a.falls ?? Infinity, a.rises ?? Infinity) - Math.min(b.falls ?? Infinity, b.rises ?? Infinity));
  if (near.length) {
    const [a] = near, usd = sum(near, x => x.own), one = near.length === 1, up = (a!.rises ?? Infinity) < (a!.falls ?? Infinity), room = Math.min(a!.rises ?? Infinity, a!.falls ?? Infinity), bet = a!.longs && a!.shorts ? `${whole(a!.longs + a!.shorts)} in trades both ways` : `a bet of ${whole(a!.longs + a!.shorts)} on ${a!.shorts ? 'falling' : 'rising'} prices`;
    out.push({ id: 'trades', title: one ? 'An exchange may close your trades' : `Exchanges may close trades on ${near.length} accounts`, usd, lead: `The most you can lose here. ${of(usd)}`, term: `Liquidation risk of margin trades. ${near.map(x => `${x.name}, ${x.note}`).join('; ')}`,
      text: `${one ? 'You have' : 'On the tightest one you have'} ${whole(a!.own)} on ${a!.name}, with ${bet}. ${a!.label === 'liquidatable' ? 'The exchange can close your trades now, and most of that money would be gone.' : `If prices ${up ? 'rise' : 'fall'} ${small(room)}, the exchange closes your trades and most of that money is gone.`}`,
      help: 'Close part of the trades, or send more dollars there.' });
  }
  return out.filter(d => d.usd >= least(s)).sort((a, b) => b.usd - a.usd).slice(0, MOST_DANGERS);
}

/** The sentences around the figures, shared by the page and the plugins (server/chatgpt/simple-view.ts). */
export const dangersNote = (found: number, s: LossSummary) => found > 1 ? `The ${found === 2 ? 'two' : 'three'} biggest dangers now, largest first. They can overlap, so don’t add them up.` : found ? 'The biggest danger now.' : `No danger that costs ${whole(least(s))} or more was found. That doesn’t mean there is none.`;
export const unpricedNote = (n: number) => `${n === 1 ? 'One position or coin has' : `${n} positions or coins have`} no readable price or debt. Nothing here covers ${n === 1 ? 'it' : 'them'}.`;
export const exitsNote = 'How fast your coins can be sold could not be tested right now.';
export const ifNothingDone = 'If you did nothing, and the lender’s price fell too.';
export const lossesNote = 'Possible losses are estimates, not forecasts. “Forced sale” means the lender sells your coins to get its loan back.';

export interface WhatIf { name: string; loss: number; note: string }
/** Falls of 10 to 50% for a wallet with crypto. A wallet of dollar coins has other dangers, so it gets the named events. */
export function whatIfs(s: LossSummary): { question: string; cases: WhatIf[] } {
  const all = s.pieces.map(r => r.piece), exposed = sum(all, p => sum(p.coins, c => isCrypto(c) ? c.usd : 0) - sum(p.owed, c => isCrypto(c) ? c.usd : 0) + betsUsd(p, isCrypto)), sale = forcedSaleAt(all, isCrypto);
  const trading = all.some(p => p.bets?.length), loans = all.some(p => p.debt > 0 && !p.bets?.length);
  const forced = (n: number) => trading && loans ? `${n === 1 ? 'One loan or trading account is' : `${n} loans or trading accounts are`} closed by force. If prices recover later, you don’t get that money back.`
    : trading ? `${n === 1 ? 'One trading account is' : `${n} trading accounts are`} closed by force: the exchange ends the trades. If prices recover later, you don’t get that money back.`
    : `${n === 1 ? 'One forced sale' : `${n} forced sales`}: the lender sells the coins behind the loan. If prices recover later, you don’t get those coins back.`;
  if (exposed >= s.netValue / 10) return { question: 'What if crypto falls by…', cases: [0.1, 0.2, 0.3, 0.5].map(x => {
    const f = totalFall(all, c => isCrypto(c) ? x : 0), started = all.some(p => afterFall(p, () => 0).forcedSale);
    return { name: `${x * 100}%`, loss: f.loss, note: f.forcedSales && !started ? forced(f.forcedSales) : f.forcedSales ? `${f.forcedSales === 1 ? `One ${trading ? 'position' : 'loan'} is` : `${f.forcedSales} ${trading ? 'positions' : 'loans'} are`} in a forced sale.` : sale ? `No forced sale. It would start after a fall of ${small(sale.fall)}.` : 'No forced sale.' };
  }) };
  return { question: 'What if…', cases: s.scenarios.filter(x => x.loss >= least(s)).sort((a, b) => a.loss - b.loss).slice(0, 4).map(x => ({ name: x.name, loss: x.loss, note: x.forcedSales ? forced(x.forcedSales) : `${x.detail}.` })) };
}

/** Small positions at one protocol on one network. */
export interface SmallGroup { key: string; name: string; where: string; own: number; count: string }
export interface Place { key: string; name: string; where: string; own: number; room: string; term: string; /** What the line of the smaller ones holds, the largest group first. */ inside?: SmallGroup[] }
function smallGroups(list: Piece[]): SmallGroup[] {
  const groups = new Map<string, { of: Piece; own: number; n: number }>();
  for (const p of list) { const key = `${p.protocol ?? ''}|${p.chain}`, g = groups.get(key) ?? { of: p, own: 0, n: 0 }; groups.set(key, { of: p, own: g.own + Math.max(0, p.own), n: g.n + 1 }); }
  return [...groups].sort(([, a], [, b]) => b.own - a.own).map(([key, { of: { protocol, chain }, own, n }]) => ({ key, name: protocol ?? 'Coins in your wallet', where: chain, own, count: `${n} ${protocol ? n === 1 ? 'position' : 'positions' : n === 1 ? 'coin' : 'coins'}` }));
}
/** Every position from 1% of what you have, the largest first, and the rest in one line. */
export function places(portfolio: Portfolio, s: LossSummary): Place[] {
  const risk = new Map<string, { risk: Risk; why: string | null }>(portfolio.protocols.flatMap(p => p.positions.map(x => [`${p.chain ?? portfolio.chain}:${x.id}`, { risk: x.risk, why: raisedText(x) }] as const)));
  const all = s.pieces.map(r => r.piece).sort((a, b) => b.own - a.own), large = all.filter(p => p.own >= least(s)), rest = all.filter(p => p.own < least(s));
  const rows = large.map((p): Place => { const room = roomOf(p), label = risk.get(p.id); return { key: p.id, name: plainName(p), where: p.protocol && p.chain.startsWith(p.protocol) ? p.chain : `${p.protocol ?? 'In your wallet'}, ${p.chain}`, own: p.own,
    room: p.kind === 'option' ? 'Set aside for an option' : p.kind === 'trading' ? p.swapsUse !== undefined ? `Its rate swaps need ${small(p.swapsUse)} of this money. At 100% they are closed by force` : p.closesAfter === undefined ? 'The distance to a forced sale is not known' : `First forced sale after a ${small(p.closesAfter)} move` : p.pooled ? `${p.pooled.amount === null ? '' : `You have ${coins(p.pooled.amount)} ${p.pooled.coin} there. `}You put in a coin, and the pool borrows to trade with it` : !p.debt ? 'No loan' : room === null ? 'The distance to a forced sale is not known' : `Forced sale after a ${small(room)} fall`,
    term: p.debt ? `${riskNames[label?.risk ?? 'unknown']}${p.healthFactor === null ? '' : `, health factor ${p.healthFactor.toFixed(4)}`}.${label?.why ? ` ${label.why}` : ''} ${p.label}` : p.label }; });
  if (rest.length) rows.push({ key: 'rest', name: rest.length === 1 ? 'One smaller one' : `${rest.length} smaller ones`, where: `Under ${whole(least(s))} each`, own: sum(rest, p => Math.max(0, p.own)), room: '', term: '', inside: smallGroups(rest) });
  return rows;
}
/** What the net value leaves out because it could not be read or priced, in one sentence. */
export function missing(portfolio: Portfolio): string | null {
  const unread = portfolio.protocols.filter(p => p.status === 'error').map(p => `${p.name}${p.chain ? ` on ${p.chain}` : ''}`).concat(portfolio.hyperliquid?.status === 'error' ? ['Hyperliquid'] : [], (portfolio.exchanges ?? []).filter(r => r.status === 'error').map(r => exchangeNames[r.exchange])), unpriced = portfolio.protocols.reduce((n, p) => n + p.positions.filter(x => x.suppliedUsd === null || x.debtUsd === null).length, 0);
  const parts = [unread.length > 0 && (unread.length > 3 ? `${unread.length} protocols could not be read` : `${list(unread)} could not be read`), unpriced > 0 && `${unpriced === 1 ? 'one position has' : `${unpriced} positions have`} no known value`].filter(Boolean);
  return parts.length ? `This may not be everything: ${parts.join(', and ')}.` : null;
}
