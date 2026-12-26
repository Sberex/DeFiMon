import parameters from '../config/config.json' with { type: 'json' };
import { riskLevelBands } from './app-config';
import { money } from './history-format';
import { bendOf, useOf } from './loan-rate';
import { LOSSES, afterFall, loanAfter, loanRoom, type OwedLoan, type Piece } from './losses';
import type { Risk } from './types';
/**
 * "Try a step before you take it" (DeFiMon Manifest, step 8). Every step is tested twice with the same fall in prices: as if
 * you take it, and as if you don't. Nothing is sent anywhere, and nothing here enters the statement.
 */
export type StepKind = 'borrow' | 'loop' | 'repay' | 'add' | 'take';
export const STEPS: Record<StepKind, { name: string; amount: string }> = {
  borrow: { name: 'Borrow more', amount: 'Borrow' },
  loop: { name: 'Borrow more and add it as collateral (a loop)', amount: 'Borrow and add' },
  repay: { name: 'Repay part of the loan', amount: 'Repay' },
  add: { name: 'Add collateral', amount: 'Add' },
  take: { name: 'Take collateral out', amount: 'Take out' },
};
/** Loans whose distance to a forced sale is known. A loan with an end date is left out: more of it costs whatever others ask for that day, which is not today's rate. So is one that no price closes. */
export const steppable = (piece: Piece) => piece.kind === 'loan' && piece.chain !== 'Hyperliquid' && !piece.term && !piece.debtLimit && piece.debt > 0 && piece.own > 0 && piece.healthFactor !== null && piece.coins.some(c => c.limit > 0);
/** Only coins that back the loan count. */
const backingOf = (piece: Piece) => piece.coins.reduce((s, c) => s + (c.limit > 0 ? c.usd : 0), 0);
/** The rest of the loan after `owing` times today's coins: a new rate for all of it (Manifest rule 36), and its pool with the change in it. */
const repriced = (loan: OwedLoan, owing: number): OwedLoan => {
  const added = loan.coins * (owing - 1), rate = loanAfter(loan, added); if (!added) return loan;
  return { ...loan, coins: loan.coins + added, rate, model: loan.model && rate !== null ? { ...loan.model, borrowed: Math.max(0, loan.model.borrowed + added), today: rate - loan.rate! + loan.model.today } : null };
};
/** The loan as it would stand after the step. Collateral comes in and goes out in the coins that are there now. */
export function afterStep(piece: Piece, kind: StepKind, usd: number): Piece {
  const debt = Math.max(0, piece.debt + (kind === 'borrow' || kind === 'loop' ? usd : kind === 'repay' ? -usd : 0)), added = kind === 'loop' || kind === 'add' ? usd : kind === 'take' ? -usd : 0;
  // Only coins that back the loan are added or taken; the others stay as they are.
  const backing = backingOf(piece), grown = backing ? Math.max(0, backing + added) / backing : 1, owned = piece.owned + Math.max(-backing, added), owing = piece.debt ? debt / piece.debt : 1, loans = piece.loans?.map(l => repriced(l, owing));
  // Interest follows the new rate. A loan without a rate model has no known cost once its size changes.
  const costs = piece.costs === null || !debt ? piece.costs && 0 : owing === 1 ? piece.costs : loans?.length && loans.every(l => l.rate !== null) ? loans.reduce((s, l) => s + l.coins * l.price * l.rate!, 0) : null;
  return { ...piece, coins: piece.coins.map(c => c.limit > 0 ? { ...c, usd: c.usd * grown } : c), owed: piece.owed.map(c => ({ ...c, usd: c.usd * owing })), owned, debt, own: owned - debt,
    healthFactor: debt && piece.healthFactor !== null ? piece.healthFactor * grown / owing : null,
    earns: piece.earns === null || !piece.owned ? null : piece.earns * owned / piece.owned, costs, ...(loans ? { loans } : {}) };
}
export interface StepResult {
  healthFactor: number | null; /** With the loan's own limits (config riskLevels). */ risk: Risk;
  /** The smallest fall of the collateral that starts a forced sale, as a fraction. Null when none does. */ saleAt: number | null;
  /** Lost when the collateral falls by the chosen part, and how much of it goes to the forced sale. */ loss: number; saleLoss: number; forcedSale: boolean;
  /** To repay after the fall to stand at the wanted health factor again. */ repay: number;
  /** Earned less paid a year before rewards. Null when a rate is not known. */ yearly: number | null;
  /** What the loan charges a year, over all its coins. */ rate: number | null; /** Days until interest alone ends in a forced sale if the loan's pools fill up; `daysKnown` tells never from not known. */ days: number | null; daysKnown: boolean;
}
/** Where this loan's labels start: also from its interest and past prices, once those were read. */
const limitsOf = (piece: Piece) => piece.limits ?? (piece.pegged ? riskLevelBands.pegged : riskLevelBands.standard);
const bandOf = (hf: number | null, piece: Piece): Risk => { const b = limitsOf(piece); return hf === null ? 'no-debt' : hf <= 1 ? 'liquidatable' : hf < b.highBelow ? 'high' : hf < b.watchBelow ? 'watch' : 'lower'; };
/** Where the "Lower risk" label starts for this loan. */
export const safeHealth = (piece: Piece) => limitsOf(piece).watchBelow;
/** The collateral falls by `fall`, and the lender's price with it. The debt keeps its price. */
export function testStep(piece: Piece, fall: number, wanted: number): StepResult {
  const fell = afterFall(piece, (c, owed) => owed || !c.limit ? 0 : fall), hf = piece.healthFactor, room = loanRoom(piece);
  return { healthFactor: hf, risk: bandOf(hf, piece), saleAt: hf === null ? null : Math.max(0, 1 - 1 / hf), loss: fell.loss, saleLoss: fell.sales, forcedSale: fell.forcedSale,
    // Debt − collateral after the fall × the lender's limit ÷ the wanted health factor.
    repay: fell.healthFactor === null ? 0 : Math.max(0, piece.debt * (1 - fell.healthFactor / wanted)), yearly: room.net, rate: piece.costs === null || !piece.debt ? null : piece.costs / piece.debt, days: room.days, daysKnown: room.known };
}
/** What borrowing or repaying does to one pool, and to everything the wallet owes there. */
export interface PoolStep { coin: string; rateNow: number | null; rateAfter: number | null; useNow: number | null; useAfter: number | null;
  /** More interest a year on all that the wallet owes in this pool, below zero when it falls. Null when a rate is not known. */ yearly: number | null; /** Owed in the same pool by other loans of the wallet, in dollars. */ elsewhere: number;
  /** The wallet's part of all loans of the pool afterwards. */ share: number | null; /** A new loan that takes the pool into the steep part of its curve, or the wallet over its share of one pool. */ pastBend: number | null; overShare: boolean }
function poolSteps(piece: Piece, after: Piece, others: Piece[]): PoolStep[] {
  return (piece.loans ?? []).map((loan, i) => {
    const then = after.loans![i]!, added = then.coins - loan.coins, { model } = loan, same = !model ? [] : others.flatMap(p => p.id === piece.id ? [] : (p.loans ?? []).filter(l => l.model?.pool === model.pool));
    const cost = (l: OwedLoan, more: number, grown = 0) => { if (l.rate !== null && l.coins + grown <= l.coins * 1e-9) return -l.coins * l.price * l.rate; const rate = loanAfter(l, more); return rate === null || l.rate === null ? null : (l.coins + grown) * l.price * rate - l.coins * l.price * l.rate; };
    const useAfter = model && useOf(model.borrowed + added, model.supplied), bend = model && bendOf(model), share = model && model.borrowed + added > 0 ? Math.min(1, (then.coins + same.reduce((s, l) => s + l.coins, 0)) / (model.borrowed + added)) : null;
    return {
      coin: loan.coin, rateNow: loan.rate, rateAfter: then.coins > loan.coins * 1e-9 ? loanAfter(loan, added) : null, useNow: model && useOf(model.borrowed, model.supplied), useAfter,
      yearly: [cost(loan, added, added), ...same.map(l => cost(l, added))].reduce((s, c) => s === null || c === null ? null : s + c, 0), elsewhere: same.reduce((s, l) => s + l.coins * l.price, 0), share,
      pastBend: added > 0 && bend !== null && useAfter! > bend + 1e-9 ? bend : null, overShare: added > 0 && share !== null && share * 100 > LOSSES.limits.onePoolLoansPercent,
    };
  });
}
export interface PlannedStep { without: StepResult; with: StepResult; after: Piece; /** Empty when the step leaves the debt as it is. */ pools: PoolStep[]; /** Why the lender would not let it happen. */ refused: string | null; /** The fall takes all of your own money in the loan, with the step and without it. */ allLost: boolean }
/** `others`: the wallet's other loans. Those in the same pool get dearer or cheaper with this step. */
export function planStep(piece: Piece, kind: StepKind, usd: number, fall: number, wanted = safeHealth(piece), others: Piece[] = []): PlannedStep {
  const backing = backingOf(piece), after = afterStep(piece, kind, usd), hf = after.healthFactor, borrows = kind === 'borrow' || kind === 'loop', pools = usd > 0 && (borrows || kind === 'repay') ? poolSteps(piece, after, others) : [];
  const empty = borrows ? (piece.loans ?? []).find(l => l.model && l.coins * usd / piece.debt > l.model.supplied - l.model.borrowed) : undefined;
  const refused = kind === 'repay' && usd > piece.debt * 1.0001 ? 'You owe less than that.' : kind === 'take' && usd > backing * 1.0001 ? 'There is less collateral than that.' : hf !== null && hf <= 1 && kind !== 'repay' && kind !== 'add' ? 'The lender would refuse this: the loan would be over its limit at once.' : empty ? `The pool has only ${wholeUsd(Math.max(0, empty.model!.supplied - empty.model!.borrowed) * empty.price)} of ${empty.coin} left to borrow.` : null;
  const without = testStep(piece, fall, wanted), then = testStep(after, fall, wanted), gone = (r: StepResult, own: number) => own >= 1 && r.loss >= own - 0.5;
  return { without, with: then, after, pools, refused, allLost: gone(without, piece.own) && gone(then, after.own) };
}
/**
 * Where "Lower risk" ends for this kind of step: the most to borrow, loop or take out, or the least to repay or add. Null
 * when no amount of it gets there. The lender may stop a new loan earlier, because it lends less than it lets a loan grow to.
 */
export function amountAtLowerRisk(piece: Piece, kind: StepKind, wanted = safeHealth(piece)): number | null {
  const hf = piece.healthFactor, debt = piece.debt, backing = backingOf(piece); if (hf === null || !debt || !backing) return null;
  if (kind === 'borrow') return Math.max(0, debt * (hf / wanted - 1));
  if (kind === 'take') return Math.max(0, backing * (1 - wanted / hf));
  if (kind === 'repay') return Math.max(0, debt * (1 - hf / wanted));
  if (kind === 'add') return Math.max(0, backing * (wanted / hf - 1));
  // A loop raises both sides: hf × (1 + x ÷ backing) ÷ (1 + x ÷ debt) = wanted.
  const room = wanted * backing - hf * debt; return hf <= wanted ? 0 : room > 0 ? backing * debt * (hf - wanted) / room : null;
}
/** The usual fall to test with: loans between coins of the same kind are closed by far smaller moves. */
export const usualFall = (piece: Piece) => (piece.pegged ? parameters.losses.usualFallPeggedPercent : parameters.losses.usualFallPercent) / 100;
export const wholeUsd = (n: number) => money(Math.round(n)).replace(/\.00$/, ''), partText = (part: number) => `${(part * 100).toFixed(1).replace(/\.0$/, '')}%`;
/** “a 20% fall”, but “an 8% fall”. */
const aFall = (part: number) => `${/^(?:8|1[18](?!\d))/.test(partText(part)) ? 'an' : 'a'} ${partText(part)} fall`;
/** The answer in one or two sentences, the same on the page and in the plugins. */
export function stepAnswer({ without: now, with: then, allLost }: PlannedStep, fall: number): { headline: string; difference: string } {
  const closer = (then.saleAt ?? 1) < (now.saleAt ?? 1), extra = then.loss - now.loss;
  return {
    headline: then.forcedSale && !now.forcedSale ? `After this step, ${aFall(fall)} would lead to a forced sale.` : then.saleAt === null ? 'After this step there is no loan left, so nothing can be sold by force.' : closer ? 'This step brings a forced sale closer.' : 'This step moves a forced sale further away.',
    // Money taken out of the loan can't be lost in it, so "you would lose less" would sound like a reason to borrow.
    difference: allLost ? `${aFall(fall).replace('a', 'A')} would take all of your own money in this loan, with this step and without it.` : Math.abs(extra) >= 1 ? `With ${aFall(fall)} you would lose ${wholeUsd(Math.abs(extra))} ${extra > 0 ? 'more' : 'less'} in this loan.` : '',
  };
}
export const stepNote = 'The collateral falls and the debt does not. The lender’s price falls with it, and the loan is closed in full. Money you borrow or take out stays with you, so only this loan is tested. Interest is before rewards, at the rate your step leads to if nobody else borrows or repays.';
export const ratePercent = (rate: number) => `${(rate * 100).toFixed(rate < 0.1 ? 2 : 1)}%`;
/** What a step costs in interest, in plain words, and the limits it would cross. The same on the page and in the plugins. */
export function poolAnswer({ pools }: PlannedStep, usd: number): { cost: string; warnings: string[] } {
  if (!pools.length) return { cost: '', warnings: [] };
  const known = pools.every(p => p.yearly !== null), yearly = pools.reduce((s, p) => s + (p.yearly ?? 0), 0), one = pools.length === 1 ? pools[0]! : null, others = pools.reduce((s, p) => s + p.elsewhere, 0);
  const moved = one && one.rateNow !== null && one.rateAfter !== null && ratePercent(one.rateNow) !== ratePercent(one.rateAfter) ? ` The rate goes from ${ratePercent(one.rateNow)} to ${ratePercent(one.rateAfter)} on all you owe in this pool${others >= 1 ? `, also on ${wholeUsd(others)} of your other loans` : ''}.` : '';
  const cost = !known ? 'What this does to your loan rate is not known, so its cost can’t be said.' : Math.abs(yearly) < 1 ? '' : `Your interest ${yearly > 0 ? 'rises' : 'falls'} by ${wholeUsd(Math.abs(yearly))} a year, which is ${partText(Math.abs(yearly) / usd)} of what you ${yearly > 0 ? 'borrow' : 'repay'}.${moved}`;
  return { cost, warnings: pools.flatMap(p => [
    p.pastBend !== null && `It would fill the pool of ${p.coin} to ${partText(p.useAfter!)}. Above ${partText(p.pastBend)} the rate climbs steeply. Your limit is to stop there.`,
    p.overShare && `You would owe ${partText(p.share!)} of everything lent out in the pool of ${p.coin}. Your limit is ${LOSSES.limits.onePoolLoansPercent}%.`,
  ].filter(x => x !== false)) };
}
/** The most a swap can lose is its amount times the slippage limit. */
export const swapRisk = (usd: number, slippagePercent: number) => ({ canLose: usd * slippagePercent / 100, atRule: usd * LOSSES.limits.peggedSlippagePercent / 100 });
/** Everything on a bridge is at risk until it arrives. How many parts keep each one within the limit. */
export const bridgeRisk = (usd: number, netValue: number) => { const most = netValue * LOSSES.limits.oneBridgeTransferPercent / 100; return { share: netValue > 0 ? usd / netValue : 0, most, parts: most > 0 ? Math.ceil(usd / most - 1e-9) : 1 }; };
