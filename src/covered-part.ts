import type { Position } from './types';
/**
 * A deposit is worth what its borrowers can pay back (DeFiMon Manifest rules 88 and 89). The server tests a deposit when its
 * market is full, when the lender has no price for the collateral, or when that price is far from the market's
 * (server/covered-part.ts).
 */
export interface CoveredDeposit {
  /** The part of the claim that can be paid back: 0.022 is 2.2%. 1 when it was tested and nothing is missing, null when it could not be worked out. */
  part: number | null;
  /** Coins owed on paper, the covered part included. */
  claim: number; symbol: string;
  /** The yearly rate on paper, before rewards. None of it is income while a part is missing. For a vault, only the interest of the failed markets is left out. */
  paperApr: number | null;
  /** Set for a vault: which part of its money is lost or lies in failed markets, and which part in markets whose value is not known. */
  vault?: { failed: number; unknown: number };
}
/** The borrowers can't pay all of it back, or nobody knows how much. */
export const failedDeposit = (p: Pick<Position, 'covered'>) => !!p.covered && p.covered.part !== 1;

const share = (part: number) => part <= 0 ? 'nothing' : part < 0.0001 ? 'less than 0.01%' : part > 0.995 ? 'all' : `about ${(part * 100).toLocaleString('en-US', { maximumFractionDigits: part < 0.1 ? 2 : 0 })}%`;
const first = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const coins = (n: number, symbol: string) => `${n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 6 : n < 1000 ? 2 : 0 })} ${symbol}`;
const yearly = (apr: number) => `${(apr * 100).toLocaleString('en-US', { maximumFractionDigits: apr < 1 ? 1 : 0 })}%`;
/** In plain words, for the position itself and for the list in Risk assessment. */
export function coveredText({ covered }: Pick<Position, 'covered'>): string {
  if (!covered || covered.part === 1) return '';
  const { part, vault, paperApr } = covered, owed = `${coins(covered.claim, covered.symbol)} is owed to you on paper.`;
  if (part === null) return `${owed} How much of it the borrowers can pay back could not be worked out, so its value is Unknown and it is left out of the totals.`;
  if (vault) return [owed, vault.failed > 0 && `${first(share(vault.failed))} of the vault is lost, or lent in markets whose borrowers can’t pay it back.`, vault.unknown > 0 && `${first(share(vault.unknown))} of the vault is in markets whose value is not known.`, `${first(share(part))} of your deposit is counted${part > 0 ? ', without the interest of those markets' : ''}.`].filter(Boolean).join(' ');
  return `${owed} The borrowers can pay back ${share(part)} of it${part > 0 ? ', and only that is counted' : ''}. Loans that their collateral covers count in full, all others with what a sale of that collateral at once brings today.${paperApr ? ` The ${yearly(paperApr)} a year shown by the lender is not counted as income, because nobody pays it.` : ''}`;
}
