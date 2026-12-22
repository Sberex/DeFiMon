import type { NetworkId } from './types';
/**
 * The DeFiMon Manifest's statement (docs/defimon-manifest.md): the lines every month, position and transaction uses,
 * in the order they are shown. Amounts are signed USD: what costs is negative.
 */
export const RULES_VERSION = 'DM-1 0.4';
export type StatementGroup = 'income' | 'expense' | 'realized' | 'unrealized' | 'external' | 'unseen' | 'unclassified';
export const STATEMENT_LINES = {
  'deposit-interest': { group: 'income', name: 'Deposit interest' },
  'savings-yield': { group: 'income', name: 'Savings-coin yield' },
  'fixed-yield': { group: 'income', name: 'Fixed yield' },
  'pool-result': { group: 'income', name: 'Pool result' },
  rewards: { group: 'income', name: 'Rewards' },
  'option-premium': { group: 'income', name: 'Option premiums' },
  'loan-interest': { group: 'expense', name: 'Loan interest' },
  'bought-yield': { group: 'expense', name: 'Cost of bought yield' },
  gas: { group: 'expense', name: 'Gas' },
  'bridge-cost': { group: 'expense', name: 'Bridge cost' },
  sold: { group: 'realized', name: 'Gains and losses on coins sold' },
  'swap-cost': { group: 'realized', name: 'Swap cost' },
  liquidation: { group: 'realized', name: 'Liquidations' },
  price: { group: 'unrealized', name: 'Price moves on what is still held' },
  'money-in': { group: 'external', name: 'Money in' },
  'money-out': { group: 'external', name: 'Money out' },
  unseen: { group: 'unseen', name: 'Moved where DeFiMon can’t look' },
  'not-classified': { group: 'unclassified', name: 'Not classified' },
} as const satisfies Record<string, { group: StatementGroup; name: string }>;
export type StatementLine = keyof typeof STATEMENT_LINES;
/** How far a number can be trusted: read on chain; from rates and time; from a price source or model; not known. */
export type Evidence = 'measured' | 'calculated' | 'estimated' | 'unknown';
export type Lines = Partial<Record<StatementLine, number>>;
export interface StatementTotals { operatingIncome: number; operatingExpenses: number; netOperating: number; realized: number; netIncome: number; unrealized: number; totalPnl: number; external: number; /** Sent to, less received from, unknown contracts and networks DeFiMon does not read: neither spent nor earned. */ unseen: number; notClassified: number }
export function statementTotals(lines: Lines): StatementTotals {
  const sum = (group: StatementGroup) => (Object.keys(lines) as StatementLine[]).reduce((s, l) => s + (STATEMENT_LINES[l].group === group ? lines[l] ?? 0 : 0), 0);
  const operatingIncome = sum('income'), operatingExpenses = sum('expense'), netOperating = operatingIncome + operatingExpenses, realized = sum('realized'), unrealized = sum('unrealized');
  return { operatingIncome, operatingExpenses, netOperating, realized, netIncome: netOperating + realized, unrealized, totalPnl: netOperating + realized + unrealized, external: sum('external'), unseen: sum('unseen'), notClassified: sum('unclassified') };
}
/** One month of the statement. `opening` + external + unseen + total P&L + not classified (+ the valuation adjustment) = `closing`. */
export interface StatementMonth {
  month: string; opening: number; closing: number; lines: Lines; evidence: Partial<Record<StatementLine, Evidence>>; totals: StatementTotals;
  /** The parts of Not classified that go in and out, so two gaps never hide each other. */
  unclassifiedIn: number; unclassifiedOut: number;
  /** Last month only: Wallet Overview's value of the closing day minus the replay's. */
  valuationAdjustment?: number;
  /** Money moved in or out (and out of view), each payment times the days left until the month's end. For the return. */
  flowDays?: number;
}
/** Money that left DeFiMon's view, by place: a network it does not read, or a contract nobody has described yet. Sent and received at the day's prices. */
export interface UnseenPlace {
  kind: 'network' | 'contract'; /** The network's name, or the contract's published name when it has one. */ name: string; /** Where the money left from or came back to. */ network: NetworkId; address?: string;
  sentUsd: number; receivedUsd: number; transactions: number; first: string; last: string;
}
/** What one position did in one month. Its lines, plus the money put in and taken out, explain its change in value. */
export interface PositionStatement {
  month: string; network: NetworkId; location: string; label: string; protocol: string; blocks: string[];
  /** The coins it held and the coins it owed during the month (left out for the wallet's own coins). */
  coins?: { owned: string[]; owed: string[] };
  opening: number; closing: number; /** Money put in minus money taken out, at the day's prices. */ paidIn: number;
  lines: Lines; /** What it earned or lost: every line but money in, money out, money out of view and Not classified. Gains on coins sold are known for the wallet as a whole, so here they are still in `price`. */ result: number; /** closing − opening − paid in − result: 0 when the position's cash check passes. */ difference: number;
}
