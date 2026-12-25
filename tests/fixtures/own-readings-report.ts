import { closeAtOverview } from '../../server/tx-history/closing.js';
import { followOwnReadings, type OwnReadingsRequest } from '../../server/tx-history/own-readings.js';
import type { LedgerRow } from '../../server/tx-history/rebuild.js';
import { matchBridges } from '../../server/tx-history/bridges.js';
import { buildReport } from '../../server/tx-history/report.js';
import { exchangeAccount, holdingKey } from '../../server/tx-history/types.js';
import type { ExchangeResult } from '../../src/exchanges.js';
import type { NetworkId, Portfolio } from '../../src/types.js';
import type { SavedExchange, WalletMonthsReport } from '../../src/wallet-months.js';
// An invented wallet on GMX, which keeps no record of past days: every rebuild saves what it saw, and the next one works from it.
export const WALLET = `0x${'a'.repeat(40)}`, DAY = 86_400, USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831', sec = (y: number, m: number, d = 1) => Date.UTC(y, m - 1, d) / 1000, iso = (t: number) => new Date(t * 1000).toISOString();
export const DEC = sec(2026, 12), JAN = sec(2027, 1), FEB = sec(2027, 2), JAN10 = JAN + 9 * DAY;
export const answer = (usd: number, more: Partial<ExchangeResult> = {}): ExchangeResult => ({ exchange: 'gmx', url: '', status: 'ok', updatedAt: iso(FEB), warnings: [], shares: [], accounts: usd ? [{ id: 'arbitrum', name: 'Arbitrum', coins: [{ symbol: 'USDC', address: USDC, amount: usd, priceUsd: 1, valueUsd: usd, backs: 1, stable: true }], trades: [], waitingUsd: 0, equityUsd: usd, ownTotalUsd: null, month: null }] : [], ...more });
export const HASH = '0xfeed', networks = new Set<NetworkId>(['arbitrum', 'avalanche', 'ethereum', 'bsc', 'base', 'polygon']);
export const request = (o: Partial<OwnReadingsRequest>): OwnReadingsRequest => ({ exchanges: [], boundaries: [], from: sec(2026, 11), end: FEB, replayed: networks, withExchange: new Map(), rows: [], named: [], listed: null, usdOf: async p => Number(p.units) / 1e6, ...o });
/** A rebuild on one day, with $20,000 on Arbitrum before anything was paid. */
export async function rebuild(end: number, now: ExchangeResult | null, saved: SavedExchange[] | undefined, deposits: { time: number; usd: number }[], from = sec(2026, 11), address = WALLET): Promise<WalletMonthsReport> {
  const boundaries = [sec(2026, 11), DEC, JAN, FEB].filter(b => b >= from && b < end), done = deposits.filter(d => d.time <= end), left = (t: number) => 20_000 - done.filter(d => d.time <= t).reduce((s, d) => s + d.usd, 0), key = holdingKey('arbitrum', 'wallet', USDC);
  const rows = done.map((d, i) => ({ network: 'arbitrum', hash: `${HASH}${i}`, time: d.time, category: 'Bridge', valueUsd: -d.usd, principalUsd: -d.usd, line: 'unseen', otherNetwork: 'gmx', notes: [], changes: [{ location: 'wallet', token: USDC, amount: -d.usd, usd: -d.usd }] }) as unknown as LedgerRow), month = (t: number) => iso(t).slice(0, 7);
  const own = await followOwnReadings(request({ exchanges: now ? [now] : [], ...(saved ? { saved } : {}), boundaries, from, end, rows, withExchange: new Map(rows.map(r => [`arbitrum:${r.hash}`, { place: 'gmx', mirrored: true }])) })), gmx = own.find(o => o.saved.place === 'gmx')!;
  const arbitrum = { network: 'arbitrum' as const, ledger: rows, months: {} as Record<string, never>, paid: new Map(rows.map(r => [`${month(r.time)}|wallet`, r.principalUsd!])), lines: rows.map(r => ({ month: month(r.time), network: 'arbitrum' as const, location: 'wallet', token: '', line: 'unseen' as const, usd: r.principalUsd!, inside: false })), snapshots: [...boundaries, end].map(t => ({ time: t, holdings: { [key]: left(t) }, valueUsd: left(t), unpriced: [] })), usage: [], expected: {}, gaps: [], measured: { read: 0, failed: 0 }, counted: new Set<string>(), unmodeledRates: {}, snapped: [], unpricedTokens: [] };
  const results = [arbitrum, ...gmx.followed ? [gmx.followed.result] : []], { pairs, unmatched } = matchBridges(results.flatMap(r => r.ledger), (_: string, t: string) => t === USDC ? 'USDC' : 'USD'), account = exchangeAccount('gmx');
  const { report } = buildReport({ address, from, anchorTime: end, anchorFile: null, boundaries, results, pairs, unmatched, prices: { gaps: [], rateSources: {}, price: () => 1, rate: () => null }, locations: new Map([[account.id, account]]), symbol: (_: string, t: string) => t === USDC ? 'USDC' : 'USD', notRebuilt: [], recovered: 0, unidentified: [], rewardsApr: new Map(), spamRemoved: 0, details: new Map(), spamRows: [], notes: [], exchanges: own.map(o => o.saved) } as unknown as Parameters<typeof buildReport>[0]);
  closeAtOverview(report, { address, chain: 'Arbitrum', updatedAt: iso(end), protocols: [], networks: [{ chain: 'Arbitrum', status: 'ok' }], wallets: [{ chain: 'Arbitrum', status: 'ok', pricedValueUsd: left(end), unpricedCount: 0, tokens: [{ address: USDC, symbol: 'USDC', balance: left(end), priceUsd: 1, valueUsd: left(end) }] }], exchanges: now ? [now] : [] } as unknown as Portfolio, null);
  return report;
}
export const deposits = [{ time: DEC - 5 * DAY, usd: 9_000 }, { time: JAN + 4 * DAY, usd: 2_000 }];
/** $10,000 on GMX on 1 January, $2,000 paid in, $13,000 on 10 January: +$1,000. */
export async function gmxInJanuary(address = WALLET): Promise<WalletMonthsReport> {
  const first = await rebuild(DEC + 24 * DAY, answer(10_000), undefined, deposits, undefined, address), second = await rebuild(JAN + DAY, answer(10_000), first.exchanges, deposits, undefined, address);
  return rebuild(JAN10, answer(13_000), second.exchanges, deposits, undefined, address);
}
