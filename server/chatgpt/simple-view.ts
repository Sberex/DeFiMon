import parameters from '../../config/config.json' with { type: 'json' };
import { exitCoins, exitSummary, readExit, type ExitReading, type ExitSummary } from '../../src/exits.js';
import { lossSummary } from '../../src/losses.js';
import { networkNames, networkOrder } from '../../src/networks.js';
import type { PendleSafetyMap } from '../../src/pendle-safety.js';
import { exchangesUsed } from '../../src/exchanges.js';
import { monthlyMerkl } from '../../src/merkl-wallet.js';
import { change, dangers, dangersNote, exitsNote, ifNothingDone, leftOut, lossesNote, missing, notInEarned, notInRates, past, places, rewardsNote, roughStart, share, sinceHistory, unpricedNote, whatIfs, worth, yearText, type Past } from '../../src/simple-view.js';
import { parseWalletMonths } from '../../src/wallet-months.js';
import type { PendleBaseAsset } from '../../src/pendle-safety.js';
import type { portfolioTotals } from '../../src/portfolio-totals.js';
import type { NetworkId, Portfolio } from '../../src/types.js';
import type { ExitQuery } from '../exits.js';
/**
 * Simple view for assistants: the same questions, sentences and dollar amounts as the page (src/simple-view.ts). From
 * saved history it takes only the page's summary of up to a year (owner decision, 23 Dec 2026), never the transactions.
 */
export interface SimpleViewReaders {
  checkExits?: (queries: ExitQuery[]) => Promise<ExitReading[]>;
  /** The wallet's rebuilt history, or null when it has none. */
  monthsFor?: (address: string) => Promise<unknown>;
  /** The coins inside Pendle parts on one network, by contract. */
  pendleBasesFor?: (network: NetworkId) => Promise<PendleSafetyMap>;
}
/** Some assistants give up after a minute. A large wallet can take 40 seconds to read, so the exit check gets what is left. */
const ANSWER_MS = parameters.plugins.simpleAnswerSeconds * 1000, LEAST_EXIT_WAIT_MS = 5_000;
const EXIT_WAIT_MS = parameters.plugins.exitWaitSeconds * 1000, HISTORY_WAIT_MS = parameters.plugins.historyWaitSeconds * 1000, PENDLE_WAIT_MS = parameters.plugins.pendleWaitSeconds * 1000, MOST_PLACES = 30;
/** An assistant waits for the whole answer, so a slow extra check is reported as not done. */
const within = <T,>(work: Promise<T>, ms: number): Promise<T | null> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work.catch(() => null), new Promise<null>(r => { timer = setTimeout(() => r(null), ms); })]).finally(() => clearTimeout(timer));
};
async function exitsOf(portfolio: Portfolio, check: SimpleViewReaders['checkExits'], ms: number): Promise<{ note: string | null; summary: ExitSummary | null }> {
  const coins = exitCoins(portfolio); if (!coins.length || !check) return { note: coins.length ? exitsNote : null, summary: null };
  let answered = false;
  const readings = await within(Promise.resolve().then(() => check(coins.map(({ network, token, amount, inVault, holders }) => ({ network, token, amount, inVault, holders })))).finally(() => { answered = true; }), ms);
  if (readings?.length === coins.length) return { note: null, summary: exitSummary(coins.map((c, i) => readExit(c, readings[i] ?? null))) };
  // The test goes on after the answer, and its results are kept for `exits.cacheMinutes`.
  return { note: answered ? exitsNote : 'How fast your coins can be sold is still being tested, so that danger may be missing here. Ask again in a minute to include it.', summary: null };
}
async function pendleBases(portfolio: Portfolio, read: SimpleViewReaders['pendleBasesFor']): Promise<Map<string, PendleBaseAsset>> {
  const chains = new Set<string>([...(portfolio.wallets ?? []).filter(w => w.tokens.some(t => t.pendle || t.pendleLp)).map(w => w.chain), ...portfolio.protocols.filter(p => p.positions.some(x => x.assets.some(a => a.pendleReference))).map(p => p.chain ?? portfolio.chain)]);
  const found = read ? await Promise.all(networkOrder.filter(n => chains.has(networkNames[n])).map(async n => [n, await within(read(n), PENDLE_WAIT_MS)] as const)) : [];
  return new Map(found.flatMap(([n, map]) => [...(map ?? [])].map(([token, base]) => [`${networkNames[n]}:${token}`, base] as const)));
}
/** What `monthsFor` gives when the wallet's owner keeps the history to themselves (server/wallet-access.ts). */ export const PRIVATE_HISTORY = 'private';
type History = { state: 'ready'; past: Past } | { state: 'none' | 'error' | 'private' };
/** No history and a history that could not be read are told apart: the first is an answer, the second is not. */
async function historyOf(address: string, read: SimpleViewReaders['monthsFor']): Promise<History> {
  if (!read) return { state: 'error' };
  const found = await within(Promise.resolve().then(async (): Promise<History> => { const body = await read(address); if (body === PRIVATE_HISTORY) return { state: 'private' }; const p = body ? past(parseWalletMonths(body)) : null; return p ? { state: 'ready', past: p } : { state: 'none' }; }), HISTORY_WAIT_MS);
  return found ?? { state: 'error' };
}
/** Coin and market names are written by strangers, so no sentence that holds one may grow without a limit. */
const clip = (text: string) => text.length > 600 ? `${text.slice(0, 599)}…` : text;

/** `portfolio` has reward rates applied and Bad debt left out, as for net value. */
export async function simpleView(portfolio: Portfolio, totals: Pick<ReturnType<typeof portfolioTotals>, 'netPortfolioValue' | 'totalInterest'>, readers: SimpleViewReaders, startedAt = Date.now()) {
  const netValue = totals.netPortfolioValue, interest = totals.totalInterest, exchanges = exchangesUsed(portfolio);
  const [history, exits, bases] = await Promise.all([historyOf(portfolio.address, readers.monthsFor), exitsOf(portfolio, readers.checkExits, Math.min(EXIT_WAIT_MS, Math.max(LEAST_EXIT_WAIT_MS, startedAt + ANSWER_MS - Date.now()))), pendleBases(portfolio, readers.pendleBasesFor)]);
  const s = netValue !== null && netValue > 0 ? lossSummary(portfolio, netValue, bases) : null, found = s ? dangers(s, exits.summary) : [], ask = s && whatIfs(s), rows = s ? places(portfolio, s) : [];
  const p = history.state === 'ready' ? history.past : null, sentences = (...all: string[]) => clip(all.filter(Boolean).join(' '));
  const unread = missing(portfolio);
  const earning = interest && interest.nplUsd !== null ? interest : null;
  return {
    youHave: { usd: netValue, exactTerm: 'Net value', mayBeIncomplete: unread },
    whyItChanged: p ? {
      status: 'ready', from: p.from, to: p.to, valueAtStartUsd: p.opening, valueAtEndUsd: p.closing, summary: sentences(change(p) + '.', leftOut(p), roughStart(p), sinceHistory(p, netValue)),
      lines: p.why.map(l => ({ name: l.name, usd: l.usd, exactTerm: l.term, note: l.note ?? null })),
    } : { status: history.state, summary: history.state === 'private' ? 'The owner of this wallet keeps its history private.' : history.state === 'none' ? 'There is no history of this wallet yet. It can be started on the History page of DeFiMon.' : 'The history could not be read right now.' },
    earnedSoFar: p ? { from: p.from, to: p.to, earnedUsd: p.earned, paidInCostsUsd: p.costs, youKeepUsd: p.keep, ofWhichRewardsUsd: p.rewards, aYearAtThisPaceUsd: p.aYear, note: sentences(yearText(p, s && !exchanges.length ? s.usual.value : null), notInEarned(p, exchanges)) } : null,
    earningAtTodaysRates: earning ? {
      earnsAMonthUsd: earning.earnedUsd, costsAMonthUsd: earning.paidUsd, youKeepAMonthUsd: earning.nplUsd, ofWhichRewardsUsd: monthlyMerkl(portfolio),
      note: ['This is what today’s rates bring, not what you have earned.', rewardsNote(monthlyMerkl(portfolio)), exchanges.length ? notInRates(exchanges, false) : s ? worth(earning.nplUsd! * 12, s.usual.value) : ''].filter(Boolean).join(' '),
    } : { earnsAMonthUsd: null, costsAMonthUsd: null, youKeepAMonthUsd: null, note: 'The rates could not be read, so this is not known.' },
    whatCouldGoWrong: {
      note: s ? unread && !found.length ? 'No danger was found in what could be read. Part of the wallet could not be read, so this doesn’t mean it is safe.' : dangersNote(found.length, s) : 'Without a net value this can’t be calculated.',
      dangers: found.map(d => ({ title: clip(d.title), possibleLossUsd: d.usd, shareOfNetValue: share(d.usd / s!.netValue), summary: clip(d.lead), why: clip(d.text), whatWouldHelp: clip(d.help), exactTerm: clip(d.term) })),
      notCovered: [unread, exits.note, s && s.unknown > 0 ? unpricedNote(s.unknown) : null].filter(n => n !== null),
    },
    whatIf: s && ask ? { question: ask.question, cases: ask.cases.map(c => ({ name: clip(c.name), lossUsd: c.loss, shareLost: share(c.loss / s.netValue), leftUsd: s.netValue - c.loss, note: clip(c.note) })), assumption: ifNothingDone } : null,
    whereIsTheMoney: rows.slice(0, MOST_PLACES).map(r => ({ name: clip(r.name), where: clip(r.where), yoursUsd: r.own, roomBeforeForcedSale: r.room || null, exactTerm: clip(r.term) || null, ...(r.inside ? { inside: r.inside.slice(0, MOST_PLACES).map(g => ({ name: clip(g.name), network: clip(g.where), holds: g.count, yoursUsd: g.own })) } : {}) })),
    placesNotListed: Math.max(0, rows.length - MOST_PLACES),
    note: lossesNote,
  };
}
