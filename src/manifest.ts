import type { HistoryPlace } from './networks';
/**
 * The DeFiMon Manifest's statement (docs/accounting/defimon-manifest.md): the lines every month, position and transaction uses,
 * in the order they are shown. Amounts are signed USD: what costs is negative.
 */
export const RULES_VERSION = 'DM-1 0.6';
export type StatementGroup = 'income' | 'expense' | 'realized' | 'exchange' | 'unrealized' | 'external' | 'unseen' | 'unclassified';
export const STATEMENT_LINES = {
  'deposit-interest': { group: 'income', name: 'Deposit interest' },
  'savings-yield': { group: 'income', name: 'Savings-coin yield' },
  'fixed-yield': { group: 'income', name: 'Fixed yield' },
  'pool-result': { group: 'income', name: 'Pool result' },
  rewards: { group: 'income', name: 'Rewards' },
  'option-premium': { group: 'income', name: 'Option premiums' },
  'funding-received': { group: 'income', name: 'Funding received' },
  'loan-interest': { group: 'expense', name: 'Loan interest' },
  'bought-yield': { group: 'expense', name: 'Cost of bought yield' },
  'funding-paid': { group: 'expense', name: 'Funding paid' },
  gas: { group: 'expense', name: 'Gas' },
  'bridge-cost': { group: 'expense', name: 'Bridge cost' },
  sold: { group: 'realized', name: 'Gains and losses on coins sold' },
  'swap-cost': { group: 'realized', name: 'Swap cost' },
  mev: { group: 'realized', name: 'Lost to MEV attacks' },
  liquidation: { group: 'realized', name: 'Liquidations' },
  'option-settlement': { group: 'realized', name: 'Option settlements' },
  'closed-trades': { group: 'realized', name: 'Closed trades' },
  'trading-fees': { group: 'realized', name: 'Trading fees' },
  'copied-address': { group: 'realized', name: 'Sent to a copied address' },
  // What an exchange's records do not split: vaults, pools, stakes and coins there, and every month they no longer reach.
  'exchange-result': { group: 'exchange', name: 'Other result on trading exchanges' },
  'open-trades': { group: 'unrealized', name: 'Open trades' },
  price: { group: 'unrealized', name: 'Price moves on what is still held' },
  // Who is behind a payment is the owner's to say (docs/history/address-questions.md). Until then it stands under "not explained yet".
  'new-money': { group: 'external', name: 'New money' },
  'living-expenses': { group: 'external', name: 'Living expenses' },
  'own-accounts': { group: 'external', name: 'Moved between your own accounts' },
  'money-in': { group: 'external', name: 'Money in' },
  'money-out': { group: 'external', name: 'Money out' },
  invested: { group: 'external', name: 'Invested where DeFiMon can’t look' },
  'investment-back': { group: 'external', name: 'Investments paid back' },
  unseen: { group: 'unseen', name: 'Moved where DeFiMon can’t look' },
  'unexplained-in': { group: 'unclassified', name: 'Came in' },
  'unexplained-out': { group: 'unclassified', name: 'Went out' },
  'not-classified': { group: 'unclassified', name: 'Balances that don’t add up' },
} as const satisfies Record<string, { group: StatementGroup; name: string }>;
export type StatementLine = keyof typeof STATEMENT_LINES;
/** What the trades on an exchange brought, where its records say so. */
export const TRADE_LINES = ['funding-received', 'funding-paid', 'closed-trades', 'trading-fees', 'open-trades'] as const satisfies readonly StatementLine[];
/** Lines that rest on what an exchange was worth at the start or the end of a month. */
export const EXCHANGE_LINES = ['exchange-result', 'open-trades'] as const satisfies readonly StatementLine[];
export const onExchanges = (lines: Lines) => EXCHANGE_LINES.some(l => lines[l]);
/** Funding changes every hour and can turn around, so it is income or cost but never part of a yearly rate. */
export const funding = (lines: Lines) => (lines['funding-received'] ?? 0) + (lines['funding-paid'] ?? 0);
/** What a payment nobody has explained yet added to or took from the wallet. It is a real payment, so it is no gap in the calculation. */
export const notExplained = (lines: Lines) => (lines['unexplained-in'] ?? 0) + (lines['unexplained-out'] ?? 0);
/** How far a number can be trusted: read on chain; from rates and time; from a price source or model; not known. */
export type Evidence = 'measured' | 'calculated' | 'estimated' | 'unknown';
export type Lines = Partial<Record<StatementLine, number>>;
export interface StatementTotals { operatingIncome: number; operatingExpenses: number; netOperating: number; realized: number; netIncome: number; /** Made or lost on trading exchanges, as far as their records do not split it. */ exchange: number; unrealized: number; totalPnl: number; external: number; /** Sent to, less received from, unknown contracts and networks DeFiMon does not read: neither spent nor earned. */ unseen: number; notClassified: number }
export function statementTotals(lines: Lines): StatementTotals {
  const sum = (group: StatementGroup) => (Object.keys(lines) as StatementLine[]).reduce((s, l) => s + (STATEMENT_LINES[l].group === group ? lines[l] ?? 0 : 0), 0);
  const operatingIncome = sum('income'), operatingExpenses = sum('expense'), netOperating = operatingIncome + operatingExpenses, realized = sum('realized'), exchange = sum('exchange'), unrealized = sum('unrealized');
  return { operatingIncome, operatingExpenses, netOperating, realized, netIncome: netOperating + realized, exchange, unrealized, totalPnl: netOperating + realized + exchange + unrealized, external: sum('external'), unseen: sum('unseen'), notClassified: sum('unclassified') };
}
/** One month of the statement. `opening` + external + unseen + total P&L + not classified (+ the valuation adjustment) = `closing`. */
export interface StatementMonth {
  month: string; opening: number; closing: number; lines: Lines; evidence: Partial<Record<StatementLine, Evidence>>; totals: StatementTotals;
  /** What the calculation could not explain, in and out apart, so two gaps never hide each other. Payments nobody has explained yet have lines of their own. */
  unclassifiedIn: number; unclassifiedOut: number;
  /** Last month: Wallet overview's value of the closing day minus the replay's. Any month: `closingOnlyUsd`. */
  valuationAdjustment?: number;
  /** The part of `valuationAdjustment` that was counted for the first time, in places without a history (`closing.closingOnly`) or when DeFiMon first saw an exchange: what was there before is not known, so it is not a gain. */
  closingOnlyUsd?: number;
  /** Money moved in or out (and out of view), each payment times the days left until the month's end. For the return. */
  flowDays?: number;
}
/** Money that left DeFiMon's view, by place: a network it does not read, or a contract nobody has described yet. Sent and received at the day's prices. */
export interface UnseenPlace {
  kind: 'network' | 'contract'; /** The network's name, or the contract's published name when it has one. */ name: string; /** Where the money left from or came back to. */ network: HistoryPlace; address?: string;
  sentUsd: number; receivedUsd: number; transactions: number; first: string; last: string;
}
/** The lines that a single transaction can lose money on. Price moves are not here: nobody can avoid them by doing a transaction better. */
export const LOSS_LINES = ['mev', 'swap-cost', 'copied-address', 'liquidation', 'option-settlement', 'bridge-cost', 'gas'] as const satisfies readonly StatementLine[];
export type LossLine = typeof LOSS_LINES[number];
/** One kind of cost in one month. `lost` (negative) + `gained` = the statement's line. */
export interface LossKind { month: string; line: LossLine; /** Transactions that lost money. */ losses: number; lost: number; gained: number }
export interface LossEvent { month: string; line: LossLine; usd: number; time: string; network: HistoryPlace; hash: string; /** What was done, in one sentence. */ what: string; /** How much less a swap between pegged coins would still have accepted. */ allowedPercent?: number }
export interface LossLog {
  kinds: LossKind[]; /** The largest losses of every month, largest first. */ events: LossEvent[];
  /** All swaps, those checked for a bot trading around them; of the swaps between pegged coins, those whose limit could be read, those that allowed more than the rule, and what these could have lost. */ swaps: { month: string; swaps: number; checked: number; read: number; loose: number; couldLoseUsd: number }[];
  /** The largest amount on a bridge at once in each month: all of it was at risk on the way. */ bridges: { month: string; usd: number; percentOfNetValue: number | null; network: HistoryPlace; hash: string }[];
}
/** What one position did in one month. Its lines, plus the money put in and taken out, explain its change in value. */
export interface PositionStatement {
  month: string; network: HistoryPlace; location: string; label: string; protocol: string; blocks: string[];
  /** The coins it held and the coins it owed during the month (left out for the wallet's own coins). */
  coins?: { owned: string[]; owed: string[] };
  opening: number; closing: number; /** Money put in minus money taken out, at the day's prices. */ paidIn: number;
  lines: Lines; /** What it earned or lost: every line but money in, money out, money out of view and Not classified. Gains on coins sold are known for the wallet as a whole, so here they are still in `price`. */ result: number; /** closing − opening − paid in − result: 0 when the position's cash check passes. */ difference: number;
}
