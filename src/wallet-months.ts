import type { HistoryPlace } from './networks';
import type { ExchangeId } from './exchanges';
import type { ExplainedDay, TradingReading } from './explained';
import type { NetworkId } from './types';
import type { LossLog, PositionStatement, StatementLine, StatementMonth, UnseenPlace } from './manifest';
import type { ChangedMonth, FinishedMonth } from './manifest-checks';
import type { QuestionsSummary } from './address-questions';
/**
 * History "Months" report: the wallet rebuilt from its transactions (server/tx-history). Written to Google Drive by the
 * monitor workflow (scripts/rebuild-wallet-history.ts) and read by the History page through
 * GET /api/wallet-history/:address/months. All money in USD. "Unknown is never zero": missing values are null.
 */
export const WALLET_MONTHS_VERSION = 1;
export const WALLET_MONTHS_FOLDER = 'DeFiMon wallet history months';
export const walletMonthsName = (address: string) => `${address.toLowerCase()}-months.json`;
export const walletLedgerName = (address: string) => `${address.toLowerCase()}-ledger.json`;
/** Live progress of a wallet's rebuild (written by the job every ~15 s, read by History's tracker). */
export const walletProgressName = (address: string) => `${address.toLowerCase()}-progress.json`;
export interface RebuildNetworkProgress { network: HistoryPlace; step: 'waiting' | 'scan' | 'receipts' | 'decode' | 'done'; done: number | null; total: number | null }
export interface RebuildProgress {
  version: 1; address: string; status: 'running' | 'done' | 'failed';
  startedAt: string; updatedAt: string; finishedAt?: string;
  /** First day of the history being rebuilt (ISO), e.g. after "Add one more month". */
  from: string;
  /** Plain words for the current step, and 0–100 overall. */
  step: string; percent: number;
  networks: RebuildNetworkProgress[];
  error?: string;
}
// A workflow can run for 350 minutes. A long step with no new counts is still active.
// Leave a margin for publishing and polling, but release abandoned jobs.
export const REBUILD_WATCH_MS = 6 * 60 * 60_000;
export function isRebuildActive(progress: RebuildProgress | null | undefined, now = Date.now()) {
  return progress?.status === 'running' && now - Date.parse(progress.updatedAt) < REBUILD_WATCH_MS;
}

export function parseRebuildProgress(value: unknown): RebuildProgress | null {
  const v = value as RebuildProgress;
  return v && v.version === 1 && typeof v.address === 'string' && ['running', 'done', 'failed'].includes(v.status) && Array.isArray(v.networks) && typeof v.percent === 'number' ? v : null;
}
export interface MonthIncome { interestEarned: number; interestPaid: number; savingsYield: number; rewards: number; swapsAndGas: number; bridgeCosts: number; total: number }
/** Signed USD amounts. Absent on legacy reports until the next rebuild. */
export interface MonthlyPnl {
  operatingIncome: number; operatingExpenses: number; netOperating: number;
  gas: number; execution: number; liquidation: number; released: number;
  closedPools: number; openPools: number; realized: number; unrealized: number; total: number;
  deposits: number; withdrawals: number; internalVolume: number; unresolved: number;
}
export interface MonthRow {
  pnl?: MonthlyPnl;
  /** Mark and coverage differences, and money that was counted for the first time. They are outside trading performance. */
  valuationAdjustment?: number;
  month: string; days: number; partial: boolean; netValueStart: number; netValueEnd: number;
  moneyInOut: number; market: number; income: MonthIncome; unexplained: number; aprPct: number | null;
  /** Forecast on the 1st (balances × that day's rates, no rewards), for the days in the row. */
  expected: number | null;
  /** Earned from rates only (interest earned + paid + savings yield): the like-for-like figure for `expected`. */
  earnedFromRates: number;
  counts: Record<string, number>; liquidations: number;
}
export interface HoldingRow { network: HistoryPlace; location: string; label: string; token: string; symbol: string; amounts: (number | null)[]; usd: (number | null)[] }
export interface PositionRateRow {
  month: string; network: HistoryPlace; location: string; label: string; kind: string;
  suppliedUsd: number; borrowedUsd: number; supplyApr: number | null; borrowApr: number | null; rewardsApr: number | null;
  margin: number | null; netApr: number | null; netUsd: number;
  /** Present when a rewards APR applies: the same figures without the rewards. */
  excludingRewards?: { margin: number | null; netApr: number | null; netUsd: number };
  /** Of a loan: the interest of the month, and the points of its rate that came from borrowing more or less than the month before (null: not known). Reports made before 24 Dec 2026 leave both out. */
  assets: { symbol: string; side: 'supply' | 'borrow'; usd: number; apr: number; paidUsd?: number; ownRate?: number | null }[];
}
/**
 * A protocol the wallet used in the window, found from its transactions. `status`: `unsupported` = DeFiMon does not
 * read it; `overview` = Wallet overview reads it but the history rebuild does not replay it yet; `route` = a swap or
 * bridge route (nothing stays there; its transactions count as swaps or bridges); `rebuilt` = fully replayed.
 */
export interface ProtocolUseRow {
  protocol: string; kind: string; status: 'unsupported' | 'overview' | 'route' | 'rebuilt' | 'infrastructure';
  networks: NetworkId[]; contracts: { network: NetworkId; address: string; name: string | null }[];
  transactions: number; sentUsd: number; receivedUsd: number; unpricedFlows: number;
  firstTime: string; lastTime: string; exampleHash: string;
  /** Network of `exampleHash` (left out by reports made before it was recorded). */
  exampleNetwork?: NetworkId;
}
/**
 * What the wallet had on Hyperliquid's exchange at a month start, in USD. It lies between `lowUsd` and `highUsd`.
 * `leaderUsd` is the vault leaders' unpaid part of the profit, already taken off. Values without it were saved before 25 December 2026 and still hold that part.
 */
export interface SavedExchangeValue { time: string; usd: number; lowUsd: number; highUsd: number; leaderUsd?: number }
/**
 * What the trades of one month brought there, in the dollar coin the exchange counts in: funding, closed trades, fees, and the change of
 * the trades still open. A part that is not known is left out. Some exchanges drop their records after weeks, so a month is read bit by
 * bit up to `until` and kept once it is over.
 */
export interface SavedExchangeParts { month: string; until: string; received?: number; paid?: number; closed?: number; fees?: number; open?: number; /** What the open trades had won when the month began. Left out where the exchange keeps that itself. */ openAtStart?: number }
/**
 * What DeFiMon itself saw on an exchange at a rebuild. `sharesUsd`: pool shares that are coins of the wallet, left out of `usd`; without it they are in.
 * `unseenUsd`: the part of the change since the reading before that no payment and no price explains, so it is neither profit nor loss.
 */
export interface ExchangeReading { time: string; usd: number; sharesUsd?: number; unseenUsd?: number }
/** A trading exchange other than Hyperliquid. Without records of its own, month starts come from what DeFiMon saw there itself. */
export interface SavedExchange { place: ExchangeId; accounts: string[]; values: SavedExchangeValue[]; split?: SavedExchangeParts[]; readings?: ExchangeReading[]; /** Payments that had to be searched for in an exchange's contract, in its coin, up to this block. */ listed?: { block: number; payments: { time: number; hash: string; amount: number }[] } }
/**
 * How the trading on an exchange did over the time of the report, from the exchange's own record. `tradingPct`: the returns between the days
 * when money moved, joined together. `moneyPct`: the growth that leads from every payment to today's value. Both are for the whole time, not
 * a year, and null when it is too short.
 */
export interface TradingReturns { from: string; to: string; days: number; /** What was made there, as in the statement. */ resultUsd: number; tradingPct: number | null; moneyPct: number | null; /** The largest fall from a high point to a low point, in percent. */ fall: { percent: number; from: string; to: string } | null }
/** One exchange, Hyperliquid included: what DeFiMon saw there last, how the days before were explained, and the returns where the exchange keeps a record. */
export interface TradingAccounts { place: HistoryPlace; reading: TradingReading; days: ExplainedDay[]; returns?: TradingReturns }
export interface WalletMonthsReport {
  version: typeof WALLET_MONTHS_VERSION; address: string; generatedAt: string; from: string; to: string;
  closing?: {
    overviewUsd: number; replayUsd: number; differenceUsd: number; valuedAt: string;
    fallback: boolean; partial: boolean; /** Counted in Wallet overview, but not rebuilt: only the closing balance is known. */ closingOnly: HistoryPlace[]; unavailable: HistoryPlace[];
  };
  /** Version of the DeFiMon Manifest the figures follow. Reports without it were made before the Manifest. */
  rules?: string;
  /** The statement by month, and the same lines by position. */
  statement?: StatementMonth[]; positionStatements?: PositionStatement[];
  /** Money that went where DeFiMon can't look, or came back from there. Largest first. */
  unseen?: UnseenPlace[];
  /** How many questions about addresses are open, by month (docs/history/address-questions.md). Never who, what or how they were answered. */
  questions?: QuestionsSummary;
  /** Finished months as they were first saved, and those a later rebuild no longer finds the same. */
  finishedMonths?: FinishedMonth[]; changedMonths?: ChangedMonth[];
  anchor: { savedAt: string; file: string | null };
  /** The places rebuilt: networks, and Hyperliquid's exchange when its past could be read. */ networks: HistoryPlace[];
  /** Times (ISO) of the columns in `netValueByChain` and `holdings`: each month start, then the anchor. */
  columns: string[];
  netValueByChain: { network: HistoryPlace; values: number[]; other: number[] }[];
  /** Hyperliquid's exchange at month starts, kept from the first rebuild that could read them. Left out when the wallet never used it. */
  exchange?: SavedExchangeValue[]; exchangeParts?: SavedExchangeParts[];
  /** The other trading exchanges the wallet used. */ exchanges?: SavedExchange[];
  /** Every day's profit explained, and the two returns, exchange by exchange. */ trading?: TradingAccounts[];
  months: MonthRow[];
  holdings: HoldingRow[];
  /** What transactions cost, kind by kind and the largest one by one (reports made before 22 Dec 2026 leave it out). */
  losses?: LossLog;
  positionRates: PositionRateRow[];
  /** Protocols used in the window (left out by reports made before this list existed). */
  protocols?: ProtocolUseRow[];
  transactions: { total: number; byCategory: Record<string, number>; spamRemoved: number; byNetwork: Record<string, number> };
  bridges: { pairs: number; byMethod: Record<string, number>; costUsd: number; unmatched: { network: HistoryPlace; hash: string; time: string; valueUsd: number }[] };
  coverage: {
    notRebuilt: { network: NetworkId; id: string; label: string; netUsd: number | null }[];
    priceGaps: { token: string; from: string; to: string; filledWith: string }[];
    rateSources: Record<string, string>; unmodeledRates: string[]; unpricedTokens: string[];
    nativeCheck: Record<string, number>; notes: string[];
    /** Balances read on chain at month starts (reports made before 22 Dec 2026 leave out this and the next three). */
    measured?: { read: number; failed: number };
    /** Balances the known transactions do not explain, largest first. `amount` = what the replay had above the chain. */
    gaps?: { month: string; network: NetworkId; location: string; label: string; token: string; symbol: string; amount: number; usd: number | null }[];
    /** Transactions the wallet indexes left out, found because a balance did not add up. */
    recoveredTransactions?: number;
    /** Balance changes with no transaction found for them, at the latest price. */
    unidentifiedMoves?: { network: NetworkId; block: number; token: string; symbol: string; amount: number; usd: number | null }[];
  };
}
export interface LedgerFileRow {
  realizedUsd?: number; gasUsd?: number; incomplete?: boolean;
  time: string; network: HistoryPlace; hash: string; category: string; valueUsd: number; changes: string; notes: string;
  /** One plain sentence: what the wallet paid and received and which positions changed (gas left out). */
  description?: string;
  /** The same changes, structured: location id and label, token address and symbol, signed amount. */
  tokens?: { location: string; label: string; token: string; symbol: string; amount: number; /** The Manifest's building block, null when no protocol description covers it. */ block?: string | null }[];
  /** Statement line of this transaction; `moved` = money only changed place. */
  line?: StatementLine | 'moved';
  /** A bot traded right before and right after this swap: its contract, its two transactions, and what that cost (in `valueUsd` already). */
  attack?: { bot: string; before: string; after: string; usd: number };
  /** For a swap between pegged coins: how much less than it really brought it would still have accepted, in percent. */
  allowedPercent?: number;
  bridgeGuid?: string; /** The network at the other end of a bridge: DeFiMon's id, or a name when DeFiMon does not read it. */ otherNetwork?: string;
  /** From the receipt: block, sender, contract called, 4-byte method, gas paid in the native coin, status. */
  block?: number; from?: string; to?: string | null; method?: string; gasFee?: number; status?: 'ok' | 'failed';
  /** Every event the transaction emitted (contract: event name; wallet token transfers with amount and direction). */
  events?: string[];
  /** Addresses the wallet's tokens moved to or from. */
  counterparties?: string[];
}
export interface WalletLedgerFile { version: 1; address: string; generatedAt: string; rows: LedgerFileRow[] }
export function parseWalletMonths(value: unknown): WalletMonthsReport {
  const v = value as WalletMonthsReport;
  if (!v || typeof v !== 'object' || v.version !== WALLET_MONTHS_VERSION || typeof v.address !== 'string' || !Array.isArray(v.months) || !Array.isArray(v.columns)) throw new Error('Not a wallet months report.');
  return v;
}
