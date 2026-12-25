import { readFile, writeFile } from 'node:fs/promises';
import type { ExchangeId } from '../src/exchanges.js';
import type { CheckedMonth } from '../src/warning-check.js';
import { warningCheck } from '../src/warning-check.js';
import { closesOf, marketKey, tradedAccounts, type Traded } from '../server/bad-day.js';
import { createAsk } from '../server/exchanges/client.js';
import { exchangeReaders } from '../server/exchanges/reader.js';
import { createInfo } from '../server/hyperliquid/client.js';
import { createHyperliquidReader } from '../server/hyperliquid/reader.js';
import { createPriceDays, type Closes } from '../server/price-days.js';
import { MARKETS } from '../src/bad-day.js';
import { checkMonth } from '../server/warning-check.js';
import { testScriptHeaders } from './test-script-headers.js';
/**
 * Once a month: were our warnings right? The trades of the public test accounts, as they were a month ago, meet the prices of the month
 * since. The count goes into config/warning-check.json, and the trades of now into analysis/warning-check-trades.json for the next time. `--first 6` counts the last six
 * months with the trades of now.
 */
type Saved = { trades: Pick<Traded, 'coin' | 'usd' | 'from'>[] };
interface Count { measured: string; about: string; months: CheckedMonth[] }
interface Trades { about: string; wallets: [ExchangeId | 'hyperliquid', string][]; next: { tradesOf: string; accounts: Saved[] } | null }
const plain = globalThis.fetch; globalThis.fetch = (url, options) => plain(url, { ...options, headers: { ...options?.headers as Record<string, string>, ...testScriptHeaders() } });
const COUNT = new URL('../config/warning-check.json', import.meta.url), TRADES = new URL('../analysis/warning-check-trades.json', import.meta.url), LEAST = { accounts: 10, days: 200 }, now = new Date(), today = now.toISOString().slice(0, 10), count = JSON.parse(await readFile(COUNT, 'utf8')) as Count, trades = JSON.parse(await readFile(TRADES, 'utf8')) as Trades, wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const at = process.argv.indexOf('--first'), first = at > 0 ? Number(process.argv[at + 1]) : 0, monthsAgo = (n: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1)).toISOString().slice(0, 7);
async function readNow(): Promise<Saved[]> {
  const readHyperliquid = createHyperliquidReader({ info: createInfo() }), out: Saved[] = [];
  for (const [place, wallet] of trades.wallets) try {
    // A loss is compared with the line of the same account, so the price of USDC makes no difference here.
    const accounts = place === 'hyperliquid' ? tradedAccounts({ ...await readHyperliquid(wallet as `0x${string}`), usdcUsd: 1 }) : tradedAccounts(null, [(await exchangeReaders[place]!(wallet as `0x${string}`))!].filter(Boolean));
    for (const a of accounts) out.push({ trades: a.trades.map(({ coin, usd, from }) => ({ coin, usd: Math.round(usd), from })).filter(t => t.usd) });
    console.log(place, wallet.slice(0, 6), accounts.map(a => a.trades.length).join(' + ') || 'no trades');
  } catch (error) { console.log(place, wallet.slice(0, 6), 'not read:', error instanceof Error ? error.message : error); }
  return out;
}
async function withPrices(accounts: Saved[], lookBack: number) {
  const prices = createPriceDays(createAsk(undefined, []), Date.now, lookBack), closes = new Map<string, Closes | null>(), all = new Map(accounts.flatMap(a => a.trades.map(t => [marketKey(t), t] as const)));
  // Hyperliquid's part of the prices is limited to some a minute, and a refused question comes back as "no price".
  let n = 0; for (const [key, t] of all) { if (n && n % (MARKETS.badDay.hyperliquidAMinute - 2) === 0) await wait(61_000); n++; closes.set(key, await closesOf(prices, t).catch(() => null)); }
  console.log(`${[...closes.values()].filter(Boolean).length} of ${closes.size} markets have prices`);
  return accounts.map(a => a.trades.map(t => ({ coin: t.coin, usd: t.usd, closes: closes.get(marketKey(t)) ?? null })));
}
const read = await readNow(); if (read.length < LEAST.accounts) throw new Error(`Only ${read.length} accounts could be read. Nothing was stored.`);
const wanted = first ? Array.from({ length: first }, (_, i) => monthsAgo(first - i)) : [monthsAgo(1)], used = first || !trades.next ? { tradesOf: today, accounts: read } : trades.next;
const bets = await withPrices(used.accounts, MARKETS.badDay.days + 31 * (wanted.length + 1)), counted = wanted.map(m => checkMonth(bets, m, used.tradesOf));
for (const m of counted) console.log(m.month, `${m.worse} of ${m.days} days in ${m.accounts} accounts were worse than the line: ${(m.worse / m.days * 100).toFixed(1)}%`);
const thin = counted.filter(m => m.accounts < LEAST.accounts || m.days < LEAST.days); if (thin.length) throw new Error(`Too little to count in ${thin.map(m => m.month).join(', ')}. Nothing was stored.`);
count.months = [...count.months.filter(m => !wanted.includes(m.month)), ...counted].sort((a, b) => a.month.localeCompare(b.month)).slice(-24); count.measured = today; trades.next = { tradesOf: today, accounts: read };
await writeFile(COUNT, `${JSON.stringify(count, null, 2)}\n`); await writeFile(TRADES, `${JSON.stringify(trades)}\n`); console.log('Together', JSON.stringify(warningCheck(count.months)), 'stored in config/warning-check.json');
