import { statementTotals, type Lines, type LossLog, type PositionStatement, type StatementMonth } from '../../src/manifest';
import type { LedgerFileRow } from '../../src/wallet-months';
/** A made-up wallet's statement for November and December 2026: it earns interest, borrows, sells a coin and sends some money to Solana. */
const month = (m: string, opening: number, closing: number, lines: Lines, unclassifiedIn: number, unclassifiedOut: number, flowDays: number): StatementMonth => ({ month: m, opening, closing, lines, totals: statementTotals(lines), unclassifiedIn, unclassifiedOut, flowDays,
  evidence: Object.fromEntries(Object.keys(lines).map(l => [l, l === 'not-classified' ? 'unknown' : l.endsWith('interest') ? (m === '2026-11' ? 'measured' : 'calculated') : ['price', 'sold', 'swap-cost'].includes(l) ? 'estimated' : 'measured'])) as StatementMonth['evidence'] });
export const statement = (): StatementMonth[] => [
  month('2026-11', 1000, 1200, { 'deposit-interest': 80, 'savings-yield': 20, rewards: 10, 'loan-interest': -40, gas: -5, sold: 15, 'swap-cost': -5, price: 225, 'money-out': -100 }, 0, 0, -1500),
  month('2026-12', 1200, 1100, { 'deposit-interest': 40, 'loan-interest': -20, gas: -2, price: -95, 'money-in': 50, 'money-out': -30, unseen: -40, 'not-classified': -3 }, 2, -5, -200),
];
const position = (m: string, location: string, label: string, protocol: string, opening: number, paidIn: number, closing: number, lines: Lines, coins?: PositionStatement['coins'], difference = 0): PositionStatement => ({ month: m, network: 'ethereum', location, label, protocol, blocks: [], ...(coins ? { coins } : {}), opening, closing, paidIn, lines, result: statementTotals(lines).totalPnl, difference });
export const positionStatements = (): PositionStatement[] => [
  position('2026-11', 'aave3:0x8787', 'Aave v3 Core', 'Aave v3', 600, 0, 870, { 'deposit-interest': 80, rewards: 10, 'loan-interest': -40, gas: -5, price: 225 }, { owned: ['wstETH'], owed: ['USDC'] }),
  position('2026-11', 'wallet', 'Wallet', '', 400, -100, 330, { 'savings-yield': 20, sold: 15, 'swap-cost': -5 }),
  position('2026-12', 'aave3:0x8787', 'Aave v3 Core', 'Aave v3', 870, 0, 793, { 'deposit-interest': 40, 'loan-interest': -20, gas: -2, price: -95 }, { owned: ['wstETH'], owed: ['USDT'] }),
  position('2026-12', 'wallet', 'Wallet', '', 330, -20, 307, {}, undefined, -3),
];
export const ledger = (): LedgerFileRow[] => [
  { time: '2026-12-10T10:00:00.000Z', network: 'ethereum', hash: '0xdec1', category: 'Position', valueUsd: 0, changes: '', notes: '', description: 'Borrowed 30 USDT', line: 'moved', tokens: [{ location: 'aave3:0x8787', label: 'Aave v3 Core', token: '0xdac1', symbol: 'USDT', amount: -30 }, { location: 'wallet', label: 'Wallet', token: '0xdac1', symbol: 'USDT', amount: 30 }] },
  { time: '2026-12-02T10:00:00.000Z', network: 'ethereum', hash: '0xdec2', category: 'Transfer out', valueUsd: -30, changes: '', notes: '', description: 'Sent 30 USDT', line: 'money-out', tokens: [{ location: 'wallet', label: 'Wallet', token: '0xdac1', symbol: 'USDT', amount: -30 }] },
  { time: '2026-11-20T10:00:00.000Z', network: 'ethereum', hash: '0xnov1', category: 'Position', valueUsd: 0, changes: '', notes: '', description: 'Deposited 1 wstETH', line: 'moved', tokens: [{ location: 'aave3:0x8787', label: 'Aave v3 Core', token: '0x7f39', symbol: 'wstETH', amount: 1 }, { location: 'wallet', label: 'Wallet', token: '0x7f39', symbol: 'wstETH', amount: -1 }] },
];
export const unseen = () => [{ kind: 'network' as const, name: 'Solana', network: 'ethereum' as const, sentUsd: 40, receivedUsd: 0, transactions: 1, first: '2026-12-12T09:00:00.000Z', last: '2026-12-12T09:00:00.000Z' }];
/** The same wallet's loss log: its causes add up to the statement's lines above. */
export const losses = (): LossLog => ({
  kinds: [{ month: '2026-11', line: 'gas', losses: 3, lost: -5, gained: 0 }, { month: '2026-11', line: 'swap-cost', losses: 2, lost: -7, gained: 2 }, { month: '2026-12', line: 'gas', losses: 1, lost: -2, gained: 0 }],
  events: [{ month: '2026-11', line: 'swap-cost', usd: -6, time: '2026-11-21T10:00:00.000Z', network: 'ethereum', hash: '0xnov2', what: 'Swapped 100 USDC for 94 USDT', allowedPercent: 6.5 }, { month: '2026-12', line: 'gas', usd: -2, time: '2026-12-10T10:00:00.000Z', network: 'ethereum', hash: '0xdec1', what: 'Borrowed 30 USDT' }],
  swaps: [{ month: '2026-11', swaps: 4, checked: 3, read: 2, loose: 1, couldLoseUsd: 6.5 }],
  bridges: [{ month: '2026-12', usd: 240, percentOfNetValue: 20, network: 'ethereum', hash: '0xdec4' }],
});
