import { closeAtOverview } from '../../server/tx-history/closing.js';
import { rebuildExchange } from '../../server/tx-history/exchange.js';
import { buildReport } from '../../server/tx-history/report.js';
import { exchangeAccount } from '../../server/tx-history/types.js';
import type { Portfolio } from '../../src/types.js';
import type { WalletMonthsReport } from '../../src/wallet-months.js';
const DAY = 86_400, sec = (m: number, d = 1) => Date.UTC(2026, m - 1, d) / 1000, NOV = sec(11), DEC = sec(12), END = sec(12, 10);
/** November and ten days of December on Nado. December's closed trades are not known, and GMX has readings only. */
export const exchangeReport = (rough = 0, address = `0x${'a'.repeat(40)}`): WalletMonthsReport => {
  const boundaries = [NOV, DEC], iso = (t: number) => new Date(t * 1000).toISOString(), split = [{ month: '2026-11', until: iso(DEC), received: 90, paid: -15, closed: 400, fees: -25, open: 49.6 }, { month: '2026-12', until: iso(END), received: 10, paid: -30 }];
  const found = { values: [{ time: NOV, usdc: 10_000, low: 10_000 - rough, high: 10_000 + rough }, { time: DEC, usdc: 9_500, low: 9_500, high: 9_500 }], leaders: new Map(), moves: [{ time: NOV + DAY, usdc: -1_000, coin: 'USDT0', amount: -1_000, hash: 'day', other: null, bridge: true, network: null, count: 1, within: DAY }] };
  const { result, values } = rebuildExchange(found, { place: 'nado', boundaries, anchorTime: END, closingUsd: 9_600, usdc: () => 1, parts: split }), account = exchangeAccount('nado');
  const { report: r } = buildReport({ address, from: NOV, anchorTime: END, anchorFile: 'fresh wallet check', boundaries, results: [result], pairs: [], unmatched: [], prices: { gaps: [], rateSources: {}, price: () => 1, rate: () => null }, locations: new Map([[account.id, account]]), symbol: (_, t) => t.toUpperCase(), notRebuilt: [], spamRemoved: 0, notes: [], exchanges: [{ place: 'nado', accounts: ['00'], values, parts: split }, { place: 'gmx', accounts: [], values: [], readings: [{ time: iso(END), usd: 5 }] }] });
  closeAtOverview(r, { address, chain: 'Arbitrum', updatedAt: iso(END), protocols: [], wallets: [], exchanges: [{ exchange: 'nado', status: 'ok', url: '', updatedAt: iso(END), warnings: [], accounts: [{ id: '00', name: null, coins: [{ symbol: 'USDT0', address: null, amount: 9_600, priceUsd: 1, valueUsd: 9_600, backs: 1, stable: true }], trades: [], waitingUsd: 0, equityUsd: 9_600, ownTotalUsd: 9_600, month: null }], shares: [] }] } as unknown as Portfolio, null);
  return r;
};
