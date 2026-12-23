import { riskLevelBands } from './app-config';
import { money } from './history-format';
import { LOSSES, afterFall, loanRoom, type Piece } from './losses';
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
/** Loans whose distance to a forced sale is known. */
export const steppable = (piece: Piece) => piece.kind === 'loan' && piece.chain !== 'Hyperliquid' && piece.debt > 0 && piece.own > 0 && piece.healthFactor !== null && piece.coins.some(c => c.limit > 0);
/** Only coins that back the loan count. */
const backingOf = (piece: Piece) => piece.coins.reduce((s, c) => s + (c.limit > 0 ? c.usd : 0), 0);
/** The loan as it would stand after the step. Collateral comes in and goes out in the coins that are there now. */
export function afterStep(piece: Piece, kind: StepKind, usd: number): Piece {
  const debt = Math.max(0, piece.debt + (kind === 'borrow' || kind === 'loop' ? usd : kind === 'repay' ? -usd : 0)), added = kind === 'loop' || kind === 'add' ? usd : kind === 'take' ? -usd : 0;
  // Only coins that back the loan are added or taken; the others stay as they are.
  const backing = backingOf(piece), grown = backing ? Math.max(0, backing + added) / backing : 1, owned = piece.owned + Math.max(-backing, added), owing = piece.debt ? debt / piece.debt : 1;
  return { ...piece, coins: piece.coins.map(c => c.limit > 0 ? { ...c, usd: c.usd * grown } : c), owed: piece.owed.map(c => ({ ...c, usd: c.usd * owing })), owned, debt, own: owned - debt,
    healthFactor: debt && piece.healthFactor !== null ? piece.healthFactor * grown / owing : null,
    earns: piece.earns === null || !piece.owned ? null : piece.earns * owned / piece.owned, costs: piece.costs === null ? null : piece.costs * owing };
}
export interface StepResult {
  healthFactor: number | null; /** With the loan's own bands (config riskLevels). */ risk: Risk;
  /** The smallest fall of the collateral that starts a forced sale, as a fraction. Null when none does. */ saleAt: number | null;
  /** Lost when the collateral falls by the chosen part, and how much of it goes to the forced sale. */ loss: number; saleLoss: number; forcedSale: boolean;
  /** To repay after the fall to stand at the wanted health factor again. */ repay: number;
  /** Earned less paid a year before rewards, and days until a jump of the loan rate ends in a forced sale. */ yearly: number | null; days: number | null;
}
const bandOf = (hf: number | null, pegged: boolean): Risk => { const b = pegged ? riskLevelBands.pegged : riskLevelBands.standard; return hf === null ? 'no-debt' : hf <= 1 ? 'liquidatable' : hf < b.highBelow ? 'high' : hf < b.watchBelow ? 'watch' : 'lower'; };
/** Where the "Lower risk" label starts for this loan. */
export const safeHealth = (piece: Piece) => (piece.pegged ? riskLevelBands.pegged : riskLevelBands.standard).watchBelow;
/** The collateral falls by `fall`, and the lender's price with it. The debt keeps its price. */
export function testStep(piece: Piece, fall: number, wanted: number): StepResult {
  const fell = afterFall(piece, (c, owed) => owed || !c.limit ? 0 : fall), hf = piece.healthFactor, room = loanRoom(piece);
  return { healthFactor: hf, risk: bandOf(hf, !!piece.pegged), saleAt: hf === null ? null : Math.max(0, 1 - 1 / hf), loss: fell.loss, saleLoss: fell.sales, forcedSale: fell.forcedSale,
    // Debt − collateral after the fall × the lender's limit ÷ the wanted health factor.
    repay: fell.healthFactor === null ? 0 : Math.max(0, piece.debt * (1 - fell.healthFactor / wanted)), yearly: room.net, days: room.days };
}
export interface PlannedStep { without: StepResult; with: StepResult; after: Piece; /** Why the lender would not let it happen. */ refused: string | null; /** The fall takes all of your own money in the loan, with the step and without it. */ allLost: boolean }
export function planStep(piece: Piece, kind: StepKind, usd: number, fall: number, wanted = safeHealth(piece)): PlannedStep {
  const backing = backingOf(piece), after = afterStep(piece, kind, usd), hf = after.healthFactor;
  const refused = kind === 'repay' && usd > piece.debt * 1.0001 ? 'You owe less than that.' : kind === 'take' && usd > backing * 1.0001 ? 'There is less collateral than that.' : hf !== null && hf <= 1 && kind !== 'repay' && kind !== 'add' ? 'The lender would refuse this: the loan would be over its limit at once.' : null;
  const without = testStep(piece, fall, wanted), then = testStep(after, fall, wanted), gone = (r: StepResult, own: number) => own >= 1 && r.loss >= own - 0.5;
  return { without, with: then, after, refused, allLost: gone(without, piece.own) && gone(then, after.own) };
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
export const usualFall = (piece: Piece) => piece.pegged ? 0.02 : 0.2;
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
export const stepNote = 'The collateral falls and the debt does not. The lender’s price falls with it, and the loan is closed in full. Money you borrow or take out stays with you, so only this loan is tested. Interest is before rewards, at today’s rates.';
/** The most a swap can lose is its amount times the slippage limit. */
export const swapRisk = (usd: number, slippagePercent: number) => ({ canLose: usd * slippagePercent / 100, atRule: usd * LOSSES.limits.peggedSlippagePercent / 100 });
/** Everything on a bridge is at risk until it arrives. How many parts keep each one within the limit. */
export const bridgeRisk = (usd: number, netValue: number) => { const most = netValue * LOSSES.limits.oneBridgeTransferPercent / 100; return { share: netValue > 0 ? usd / netValue : 0, most, parts: most > 0 ? Math.ceil(usd / most - 1e-9) : 1 }; };
