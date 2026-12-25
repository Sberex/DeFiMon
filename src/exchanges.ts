import { riskLevelBands } from './app-config';
import type { Risk } from './types';
/**
 * One form for every exchange where a wallet trades with margin (docs/derivatives-specification.md, "One form for every
 * exchange"). A reader fills it; net value, distance to a forced close, page and risk then work without new code.
 * All amounts are dollars at verified prices. Plus always means: to the wallet.
 */
export type ExchangeId = 'lighter' | 'lighter-robinhood' | 'aster' | 'arcus';
export interface ExchangeCoin { symbol: string; /** Its contract, where it has one. */ address: string | null; /** Negative for a loan of the exchange. */ amount: number; priceUsd: number | null; valueUsd: number | null }
export interface ExchangeTrade {
  id: string; market: string; /** The coin, company or commodity whose price it follows. */ coin: string; kind: 'crypto' | 'other';
  side: 'long' | 'short'; size: number; /** What the whole position is worth: never net value. */ sizeUsd: number; entryPrice: number | null; markPrice: number;
  /** What closing it at the mark price would add to the coins of the account. */ valueUsd: number;
  /** Isolated money can only be lost with this trade. Null for cross margin, which all trades share. */ isolatedUsd: number | null;
  /** The least money this trade needs behind it. */ maintenanceUsd: number | null; /** The exchange's own price of the forced close. */ closePrice: number | null; leverage: number | null;
  /** Since opening. Null where the exchange does not say. */ priceUsd: number | null; fundingUsd: number | null;
  /** Funding now, for a year, as a fraction of the size; plus when this side receives it. */ fundingApr: number | null;
}
export interface ExchangeAccount {
  id: string; /** Null for the main account. */ name: string | null; coins: ExchangeCoin[]; trades: ExchangeTrade[];
  /** Funding and fees that have grown but are not booked yet. */ waitingUsd: number;
  /** Coins less loans, plus the value of the trades, plus what waits. This is the net value. */ equityUsd: number;
  /** The exchange's own total for the same things, to compare with. Null when it gives none. */ ownTotalUsd: number | null;
  /** The money of the last 30 days: what it made, and what was put in less taken out. Null when the exchange does not say. */ month: { resultUsd: number; movedUsd: number } | null;
}
/** A pool share, a vault share or a stake: its own row, counted once and never as margin. */
export interface ExchangeShare {
  id: string; name: string; kind: 'pool' | 'vault' | 'stake'; url: string | null; /** Coins or shares, with their name. */ amount: number; symbol: string; valueUsd: number | null;
  /** Put in less taken out, for what is still there. */ paidUsd: number | null; resultUsd: number | null; /** How and when the money comes back, in words. */ wayOut: string; /** Milliseconds; null when it is not locked. */ freeOn: number | null; notes: string[];
}
export interface ExchangeResult { exchange: ExchangeId; name: string; url: string; status: 'ok' | 'partial' | 'error' | 'private'; updatedAt: string; warnings: string[]; accounts: ExchangeAccount[]; shares: ExchangeShare[]; /** Coins that lie on the exchange beside the accounts. */ coins: ExchangeCoin[] }

const sum = <T,>(all: readonly T[], f: (x: T) => number) => all.reduce((s, x) => s + f(x), 0);
export const equityOf = (a: Pick<ExchangeAccount, 'coins' | 'trades' | 'waitingUsd'>) => sum(a.coins, c => c.valueUsd ?? 0) + sum(a.trades, t => t.valueUsd) + a.waitingUsd;
export const signed = (t: Pick<ExchangeTrade, 'side' | 'sizeUsd'>) => t.side === 'long' ? t.sizeUsd : -t.sizeUsd;
/** Nobody can ask the owner for more than the account holds. */
export const exchangeValue = (r: ExchangeResult) => sum(r.accounts, a => Math.max(0, a.equityUsd)) + sum(r.shares, s => s.valueUsd ?? 0) + sum(r.coins, c => c.valueUsd ?? 0);

export function exchangeTotals(results: readonly ExchangeResult[] = []) {
  const trades = results.flatMap(r => r.accounts.flatMap(a => a.trades)), missing = (r: ExchangeResult) => r.status !== 'ok' || [...r.coins, ...r.accounts.flatMap(a => a.coins)].some(c => c.valueUsd === null) || r.shares.some(s => s.valueUsd === null);
  const known = results.filter(r => r.status === 'ok' || r.status === 'partial');
  return {
    open: known.some(r => r.accounts.length || r.shares.length || r.coins.length), partial: results.some(missing), hasKnown: known.length > 0, valueUsd: sum(known, exchangeValue),
    accountsUsd: sum(known, r => sum(r.accounts, a => Math.max(0, a.equityUsd))), sharesUsd: sum(known, r => sum(r.shares, s => s.valueUsd ?? 0)), positions: trades.length, exposureUsd: sum(trades, t => t.sizeUsd),
  };
}

/** One margin account in numbers: all trades that can be closed together. */
export interface MarginPool { equity: number; maintenance: number; /** Longs less shorts, together with margin coins whose price moves. */ net: number; /** Longs plus shorts. */ gross: number }
export interface Room { /** The smallest common fall and rise of all prices that ends in a forced close, as fractions. Null: a common move that way cannot do it. */ falls: number | null; rises: number | null; /** The move against every single trade at once that would do it. */ allWrong: number | null; label: Risk }
/** The bands of the health factor: a fall of 1 − 1/1.1 = 9.1% is what a health factor of 1.1 allows. */
export function roomRisk(room: number | null): Risk {
  if (room === null) return 'unknown'; if (room <= 0) return 'liquidatable';
  const { highBelow, watchBelow } = riskLevelBands.standard; return room < 1 - 1 / highBelow ? 'high' : room < 1 - 1 / watchBelow ? 'watch' : 'lower';
}
/** The same formula as Lighter's own price of a forced close: E + N·x = M·(1 + x). */
export function roomOf(p: MarginPool): Room {
  const spare = p.equity - p.maintenance; if (!p.gross && !p.maintenance) return { falls: null, rises: null, allWrong: null, label: 'no-debt' };
  if (spare <= 0) return { falls: 0, rises: 0, allWrong: 0, label: 'liquidatable' };
  const slope = p.net - p.maintenance, x = slope ? -spare / slope : Infinity, falls = x < 0 && x > -1 ? -x : null, rises = x > 0 && Number.isFinite(x) ? x : null;
  return { falls, rises, allWrong: spare / (p.gross + p.maintenance), label: roomRisk(Math.min(falls ?? Infinity, rises ?? Infinity)) };
}
/** How far the price is from the forced close of this one trade, as a fraction. */
export const tradeRoom = (t: Pick<ExchangeTrade, 'side' | 'markPrice' | 'closePrice'>) => t.closePrice === null || !(t.closePrice > 0) || !(t.markPrice > 0) ? null : Math.max(0, (t.side === 'long' ? t.markPrice - t.closePrice : t.closePrice - t.markPrice) / t.markPrice);
