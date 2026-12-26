import { EXITS, type Exit } from './exits';
import { dayText, daysLeft, hasEnded } from './fixed-term';
import { LOSSES, coinFacts, daysText, loanRoom, untested, type Piece } from './losses';
import { networkNames } from './networks';
/**
 * The health of a position (DeFiMon Manifest, section Risk). It says whether something is wrong today; the risk label says
 * how close a loan is to a forced sale, and does not change. What could not be read is never called healthy.
 */
export type Health = 'healthy' | 'weakened' | 'impaired' | 'unknown';
export interface PositionHealth { piece: Piece; state: Health; /** What was found, the most serious first. */ reasons: string[]; /** Your money in it if its impaired coins were sold today. */ atSale: number }
interface Finding { state: 'weakened' | 'impaired' | 'unknown'; reason: string; /** The issuer's trouble follows the coin to every network and into every pool share. */ issuer?: boolean }
const percent = (part: number) => `${part >= 0.1 ? Math.round(part * 100) : (part * 100).toFixed(1)}%`;
/** With a small sale (`smallSaleUsd`) already losing this much, there is no market to take a price from. */
const NO_MARKET = EXITS.noMarketPercent / 100;

/** `it`: the position is this coin and nothing else, so its name need not be repeated. */
export function coinFindings(e: Exit, it = false): Finding[] {
  const name = it ? 'It' : e.symbol, out: Finding[] = [], r = e.reading?.redemption, sale = e.reading?.sale;
  if (!e.reading) return [{ state: 'unknown', reason: `The way out of ${e.symbol} was not checked` }];
  const frozen = r?.state === 'closed' || r?.state === 'part' && (r.amount ?? 0) < e.amount * LOSSES.frozenBelowPercent / 100;
  if (frozen) out.push({ state: 'impaired', issuer: true, reason: `Withdrawals of ${e.symbol} are closed: its vault pays almost nothing today` });
  // A price is a warning, not yet a verdict: one reading can be a short dip.
  if (e.gap !== null && e.gap >= EXITS.costlyPercent / 100 && e.gap < NO_MARKET) out.push({ state: 'weakened', reason: `${name} sells ${percent(e.gap)} under the value DeFiMon counts` });
  if (!frozen && e.verdict === 'stuck') out.push({ state: 'weakened', reason: sale?.state === 'none' ? `No buyer was found for ${it ? 'it' : e.symbol}` : `${name} is hard to sell: all of it at once brings ${percent((e.now ?? 0) / e.usd)} of its value` });
  if (e.verdict === 'unknown') out.push({ state: 'unknown', reason: `The way out of ${e.symbol} could not be read` });
  return out;
}
/** Every position's state. `exits` is null while the ways out are still being tested: then only loans are judged. */
export function positionHealth(all: Piece[], exits: Exit[] | null): PositionHealth[] {
  const key = (chain: string, token: string) => `${chain}:${token.toLowerCase()}`, byToken = new Map((exits ?? []).map(e => [key(networkNames[e.network], e.token), e])), issuerTrouble = new Map<string, Finding>();
  for (const e of exits ?? []) for (const f of coinFindings(e)) if (f.issuer) issuerTrouble.set(coinFacts(networkNames[e.network], e.token, e.symbol).coin, f);
  return all.map(piece => {
    const found: Finding[] = [], own = piece.tokens.flatMap(t => byToken.get(key(piece.chain, t)) ?? []);
    for (const e of own) found.push(...coinFindings(e, piece.tokens.length === 1 && piece.debt === 0));
    // Collateral of a sold option stays locked until it ends, so its way out is not a sale. Everything else must have been tested.
    if (piece.pooled) for (const reason of piece.pooled.way.reasons) found.push({ state: piece.pooled.way.state as Finding['state'], reason });
    else if (exits && piece.kind !== 'option' && piece.own >= EXITS.minimumUsd && !own.length) found.push({ state: 'unknown', reason: 'Its way out was not tested' });
    for (const c of piece.coins) { const f = issuerTrouble.get(c.coin); if (f && !found.some(x => x.reason === f.reason)) found.push(f); }
    if (piece.unpaid) found.push({ state: 'impaired', reason: `The borrowers can pay back only ${piece.unpaid.part < 0.0001 ? 'less than 0.01%' : percent(piece.unpaid.part)} of this deposit` });
    if (piece.healthFactor !== null && piece.healthFactor < 1) found.push({ state: 'impaired', reason: 'The lender can sell the collateral now' });
    const { term } = piece;
    if (term?.kind === 'loan' && hasEnded(term)) found.push({ state: 'impaired', reason: 'Its last day has passed, so anybody can close it now' });
    else if (term?.kind === 'loan' && daysLeft(term) < LOSSES.limits.daysToReact) found.push({ state: 'weakened', reason: `It has to be paid back by ${dayText(term.endsAt)}, or anybody can close it` });
    const room = piece.debt > 0 ? loanRoom(piece) : null;
    if (room && room.days !== null && room.days > 0 && room.days < LOSSES.limits.daysToReact) found.push({ state: 'weakened', reason: `If its pool fills up and stays full, interest alone leads to a forced sale after ${daysText(room.days).toLowerCase()}` });
    // Without the pool's rate model the same can't be ruled out for a loan with a thin cushion. The highest rate ever seen would not close a thicker one in that time.
    if (room && !room.known && piece.loans?.length && piece.healthFactor !== null && piece.healthFactor > 1 && Math.log(piece.healthFactor) < LOSSES.highestRatePercent / 100 * LOSSES.limits.daysToReact / 365) found.push({ state: 'unknown', reason: 'How its loan rate rises when its pool fills up could not be read' });
    const lent = piece.coins.filter(c => c.free !== undefined && c.free !== null), locked = lent.reduce((s, c) => s + c.usd - c.free!, 0);
    // Until its last day a claim is locked as agreed. After it, only missing money of the borrowers holds it back.
    if (term) { if (hasEnded(term) && locked >= LOSSES.minimumUsd) found.push({ state: 'weakened', reason: 'Its last day has passed, but its borrowers have not paid all of it back yet' }); }
    else if (locked >= LOSSES.minimumUsd && locked > lent.reduce((s, c) => s + c.usd, 0) * EXITS.stuckBelowPercent / 100) found.push({ state: 'weakened', reason: `Almost all of its lending pool is lent out: ${percent(1 - locked / lent.reduce((s, c) => s + c.usd, 0))} of the deposit could be taken out today` });
    if (piece.band && piece.band.start <= 0) found.push({ state: 'weakened', reason: 'The lender is exchanging the collateral into the borrowed coin now' });
    if (untested(piece)) found.push({ state: 'unknown', reason: 'The distance to a forced sale could not be read' });
    const order = { impaired: 0, weakened: 1, unknown: 2 }, sorted = [...found].sort((a, b) => order[a.state] - order[b.state]);
    // Only an impaired coin is counted at what it sells for; the rest keeps the value DeFiMon shows.
    const impaired = own.filter(e => coinFindings(e).some(f => f.state === 'impaired') || piece.coins.some(c => issuerTrouble.has(c.coin))), lost = impaired.reduce((s, e) => s + piece.owned * Math.max(0, e.usd - Math.max(e.now ?? 0, e.week ?? 0)) / e.usd * share(piece, e), 0);
    return { piece, state: sorted[0]?.state ?? 'healthy', reasons: sorted.map(f => f.reason), atSale: Math.max(0, piece.own) - Math.min(Math.max(0, piece.own), lost) };
  });
}
/** The part of a position that sits in this coin. */
const share = (piece: Piece, e: Exit) => { const total = piece.coins.reduce((s, c) => s + c.usd, 0), i = piece.tokens.indexOf(e.token); return piece.tokens.length === 1 || !total || i < 0 || !piece.coins[i] ? 1 : piece.coins[i]!.usd / total; };
