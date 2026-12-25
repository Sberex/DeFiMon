import { readFile, writeFile } from 'node:fs/promises';
import { breakRate, hackRate, monthFalls, suspicious, type CoinHistory, type Hack } from '../server/risk-rates.js';
/** Measures the chances behind "What could you lose?" again and writes config/risk-rates.json. `--accept` stores a large change. */
const FILE = new URL('../config/risk-rates.json', import.meta.url), DAY = 86_400, today = new Date();
const read = async <T,>(url: string): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json() as T; }
    catch (error) { if (attempt === 4) throw new Error(`${url} did not answer: ${error instanceof Error ? error.message : error}`); await new Promise(done => setTimeout(done, attempt * 2_000)); }
  }
};
type Coin = { id: string; symbol: string; pegType: string; pegMechanism: string; gecko_id: string | null };
const [list, prices, hacks, deposits] = await Promise.all([read<{ peggedAssets: Coin[] }>('https://stablecoins.llama.fi/stablecoins?includePrices=true'), read<{ date: number | string; prices: Record<string, number> }[]>('https://stablecoins.llama.fi/stablecoinprices'), read<Hack[]>('https://api.llama.fi/hacks'), read<{ date: number; tvl: number }[]>('https://api.llama.fi/v2/historicalChainTvl')]);
const dollars = list.peggedAssets.filter(c => c.pegType === 'peggedUSD' && c.gecko_id), histories: CoinHistory[] = [], queue = dollars.values();
await Promise.all(Array.from({ length: 12 }, async () => { for (const c of queue) {
  const chart = await read<{ date: number | string; totalCirculating?: { peggedUSD?: number } }[]>(`https://stablecoins.llama.fi/stablecoincharts/all?stablecoin=${encodeURIComponent(c.id)}`);
  histories.push({ symbol: c.symbol, mechanism: c.pegMechanism, circulating: new Map(chart.map(x => [Math.floor(Number(x.date) / DAY), x.totalCirculating?.peggedUSD ?? 0])), prices: new Map(prices.flatMap(p => { const v = p.prices[c.gecko_id!]; return v ? [[Math.floor(Number(p.date) / DAY), v] as const] : []; })) });
} }));
const now = Math.floor(today.getTime() / 1000), SIX_YEARS = 2_190;
const history = async (coin: string) => { const out = new Map<number, number>(); for (let start = now - SIX_YEARS * DAY; start < now; start += 400 * DAY) { const span = Math.min(400, Math.floor((now - start) / DAY)); if (span < 1) break; const r = await read<{ coins: Record<string, { prices: { timestamp: number; price: number }[] }> }>(`https://coins.llama.fi/chart/coingecko:${coin}?start=${start}&span=${span}&period=1d&searchWidth=600`); for (const p of Object.values(r.coins)[0]?.prices ?? []) out.set(Math.floor(p.timestamp / DAY), p.price); } return monthFalls(out); };
// Staked ETH stands for ETH and the weaker of two large DeFi coins for every other coin.
const [btc, eth, aave, uni] = await Promise.all(['bitcoin', 'wrapped-steth', 'aave', 'uniswap'].map(history)) as [Awaited<ReturnType<typeof history>>, ...Awaited<ReturnType<typeof history>>[]];
const falls = (k: 'bad' | 'worst' | 'rise') => ({ BTC: btc[k], ETH: eth![k], other: Math.max(aave![k], uni![k]) });
const before = JSON.parse(await readFile(FILE, 'utf8')), plain = ({ broken: _, ...r }: ReturnType<typeof breakRate>) => r, lastYear = today.getUTCFullYear() - (today.getUTCMonth() < 6 ? 1 : 0);
const cash = breakRate(histories, m => m === 'fiat-backed'), other = breakRate(histories, m => m === 'crypto-backed' || m === 'crytpo-backed'), hack = hackRate(hacks, deposits, Array.from({ length: lastYear - 2020 }, (_, i) => 2021 + i));
const after = { ...before, measured: today.toISOString().slice(0, 10), coinBreak: { ...before.coinBreak, cash: plain(cash), other: plain(other) }, hack: { ...hack, years: `2021 to ${lastYear}` }, badMonth: { ...before.badMonth, fallPercent: falls('bad') }, worstMonth: { ...before.worstMonth, fallPercent: falls('worst') }, risingMonth: { ...before.risingMonth, risePercent: falls('rise') } };
console.log(JSON.stringify({ cash: after.coinBreak.cash, other: after.coinBreak.other, hack: after.hack, bad: after.badMonth.fallPercent, worst: after.worstMonth.fallPercent, rising: after.risingMonth.risePercent }, null, 1));
console.log('Broken coins:', [...cash.broken, ...other.broken].map(b => `${b.symbol} ${new Date(b.day * DAY * 1000).toISOString().slice(0, 7)} $${b.price.toFixed(2)}`).join(', '));
const odd = suspicious(before, after);
if (odd.length && !process.argv.includes('--accept')) { console.error(`Not stored. Look at the data first, then run it with --accept:\n${odd.join('\n')}`); process.exit(1); }
await writeFile(FILE, `${JSON.stringify(after, null, 2)}\n`); console.log('Stored in config/risk-rates.json');
