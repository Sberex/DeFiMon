import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Refused, type Ask } from '../server/exchanges/client';
import { createNado } from '../server/exchanges/nado';
import { createPolymarket } from '../server/exchanges/polymarket';
import { createRisex } from '../server/exchanges/risex';
import { closeAt, exchangeRooms, exchangeTotals, settledCoins } from '../src/exchanges';
// Answers for public wallets on 25 December 2026, cut down to what is read (docs/derivatives/derivatives-specification.md, test wallets 14, 19, 29, 50 and 51).
interface Saved { at: number; risex: Record<'cross' | 'isolated', { account: string; details: { data: { summary: Record<string, string>; positions: Record<string, unknown>[] } }; funding: Record<string, unknown> }> & { markets: unknown }; nado: Record<'pool' | 'isolated', { account: string; subaccounts: { subaccounts: { isolated: boolean }[] }; info: { data: { healths: { health: string }[] } }; isolated: unknown; snapshots: unknown; portfolio: unknown }> & { symbols: unknown; rates: unknown }; polymarket: { account: string; portfolio: { equity: string }; instruments: unknown; tickers: unknown } }
const saved = JSON.parse(readFileSync(new URL('./fixtures/more-exchanges.json', import.meta.url), 'utf8')) as Saved, one = async () => 1, now = () => saved.at, NOBODY = '0x0000000000000000000000000000000000000001', sum = (all: number[]) => all.reduce((s, x) => s + x, 0);

describe('RISEx', () => {
  const ask = (w: 'cross' | 'isolated', change: (x: Saved['risex']['cross']) => void = () => {}, asked: string[] = []): Ask => async <T,>(url: string) => { const s = structuredClone(saved.risex[w]); change(s); asked.push(url); const id = /market_id=(\d+)/.exec(url)?.[1], found = url.includes('portfolio/details') ? s.details : id ? s.funding[id] : saved.risex.markets; if (!found) throw new Refused(500, ''); return found as T; };
  it('finds closed profit that is in neither the coins nor the unrealized profit, and the funding that waits', async () => {
    const r = await createRisex(ask('cross'), one, now)(saved.risex.cross.account), a = r.accounts[0]!; expect(r).toMatchObject({ status: 'ok', warnings: [] }); expect(a.trades).toHaveLength(7); expect(Math.abs(a.equityUsd - a.ownTotalUsd!)).toBeLessThan(0.01);
    // Cash plus unrealized profit misses hundreds of thousands of dollars.
    expect(a.equityUsd - a.coins[0]!.valueUsd! - sum(a.trades.map(t => t.priceUsd!))).toBeGreaterThan(300_000);
    const btc = a.trades.find(t => t.coin === 'BTC')!; expect(btc).toMatchObject({ side: 'short', kind: 'crypto', isolatedUsd: null }); expect(btc.fundingUsd).toBeGreaterThan(0); expect(closeAt(a, btc)).toEqual({ price: btc.closePrice, own: true }); expect(exchangeRooms(a)).toMatchObject({ falls: null, label: 'lower' });
  });
  it('keeps the money of an isolated trade apart without counting it twice', async () => {
    const r = await createRisex(ask('isolated'), async () => 0.999, now)(saved.risex.isolated.account), a = r.accounts[0]!, t = a.trades[0]!; expect(Math.abs(a.equityUsd - a.ownTotalUsd!)).toBeLessThan(0.01); expect(t).toMatchObject({ coin: 'SPY', kind: 'other', side: 'long' });
    expect(t.isolatedUsd).toBeGreaterThan(t.maintenanceUsd!); expect(t.isolatedUsd).toBeLessThan(a.equityUsd); expect(a.coins[0]!.priceUsd).toBe(0.999);
  });
  it('asks for the funding of the largest trades only and takes the rest from the exchange’s total', async () => {
    const asked: string[] = [], many = (s: Saved['risex']['cross']) => { const open = s.details.data.positions.find(p => p.market_name === 'BTC/USDC')!; s.details.data.positions.push(...Array.from({ length: 6 }, (_, i) => ({ ...open, market_id: `9${i}`, size: '-0.0001', quote_balance: '5' }))); };
    const r = await createRisex(ask('cross', many, asked), one, now)(saved.risex.cross.account); expect(asked.filter(u => u.includes('position/funding'))).toHaveLength(10); expect(r.accounts[0]!.trades).toHaveLength(13); expect(r.accounts[0]!.trades.at(-1)!.fundingUsd).toBeNull(); expect(r.accounts[0]!.equityUsd).toBeCloseTo(r.accounts[0]!.ownTotalUsd!, 4);
  });
  it('says when the totals differ and is silent about an unknown wallet', async () => {
    expect((await createRisex(ask('cross', s => { s.details.data.summary.total_account_value = '1000000'; }), one, now)(saved.risex.cross.account)).warnings[0]).toContain('RISEx counts $1,000,000');
    const nothing = ask('cross', s => { s.details = { data: { summary: { usdc_balance: '0', total_account_value: '0' }, positions: [{ market_id: '1', market_name: 'BTC/USDC', size: '0', quote_balance: '0' }] } }; }); expect(await createRisex(nothing, one, now)(NOBODY)).toMatchObject({ status: 'ok', accounts: [] });
    await expect(createRisex(ask('cross'), async () => null, now)(saved.risex.cross.account)).rejects.toThrow('No dollar price');
  });
});

describe('Nado', () => {
  const ask = (w: 'pool' | 'isolated', change: (x: Saved['nado']['pool']) => void = () => {}): Ask => async <T,>(_: string, body: unknown) => {
    const s = structuredClone(saved.nado[w]), b = body as Record<string, unknown>; change(s);
    const found = 'subaccounts' in b ? s.subaccounts : 'account_snapshots' in b ? s.snapshots : 'portfolio' in b ? s.portfolio : 'funding_rates' in b ? saved.nado.rates : { subaccount_info: s.info, isolated_positions: s.isolated, symbols: saved.nado.symbols }[String(b.type)]; if (!found) throw new Refused(500, ''); return structuredClone(found) as T;
  };
  it('gets Nado’s own total with the pool share, a coin that counts for less and a loan', async () => {
    const r = await createNado(ask('pool'), one, now)(saved.nado.pool.account), a = r.accounts[0]!, coin = (s: string) => a.coins.find(c => c.symbol === s)!; expect(r).toMatchObject({ status: 'ok', warnings: [], shares: [] }); expect(Math.abs(a.equityUsd - a.ownTotalUsd!)).toBeLessThan(0.01);
    expect(coin('NLP')).toMatchObject({ backs: 0.85, stable: true }); expect(coin('NLP').note).toContain('4 days'); expect(coin('wNVDAx')).toMatchObject({ backs: 0.8, stable: false }); expect(coin('USDT0').valueUsd).toBeLessThan(-20_000);
    // What is left above the limit is Nado's own figure.
    const need = sum(a.trades.map(t => t.maintenanceUsd!)), behind = a.equityUsd - sum(a.coins.map(c => c.valueUsd! * (1 - c.backs))); expect(behind - need).toBeCloseTo(Number(saved.nado.pool.info.data.healths[1]!.health) / 1e18, 1);
    const silver = a.trades.find(t => t.coin === 'XAG')!; expect(silver).toMatchObject({ side: 'short', kind: 'other', closePrice: null }); expect(silver.priceUsd! / silver.sizeUsd).toBeCloseTo((silver.entryPrice! - silver.markPrice) / silver.markPrice, 6); expect(silver.fundingUsd).toBeGreaterThan(1_000);
    expect(a.month).toMatchObject({ days: 30 }); expect(sum(settledCoins(a).map(c => c.valueUsd!))).toBeCloseTo(a.equityUsd, 6); expect(exchangeTotals([r])).toMatchObject({ positions: 3, partial: false });
  });
  it('counts isolated trades with their own money, and lets trades that protect each other need less', async () => {
    const r = await createNado(ask('isolated'), one, now)(saved.nado.isolated.account), a = r.accounts[0]!; expect(Math.abs(a.equityUsd - a.ownTotalUsd!)).toBeLessThan(0.01); expect(a.trades).toHaveLength(2);
    for (const t of a.trades) { expect(t.isolatedUsd).toBeGreaterThan(t.maintenanceUsd!); expect(closeAt(a, t)!.own).toBe(false); } expect(sum(a.trades.map(t => t.isolatedUsd!))).toBeLessThan(a.equityUsd + 0.01);
    const full = (await createNado(ask('pool'), one, now)(saved.nado.pool.account)).accounts[0]!, more = (await createNado(ask('pool', s => { s.info.data.healths[1]!.health = String(BigInt(s.info.data.healths[1]!.health) + 1_000n * 10n ** 18n); }), one, now)(saved.nado.pool.account)).accounts[0]!;
    expect(sum(full.trades.map(t => t.maintenanceUsd!)) - sum(more.trades.map(t => t.maintenanceUsd!))).toBeCloseTo(1_000, 0);
  });
  it('says when the totals differ, and is silent about an unknown wallet', async () => {
    expect((await createNado(ask('pool', s => { s.info.data.healths[2]!.health = '1000000000000000000000'; }), one, now)(saved.nado.pool.account)).warnings[0]).toContain('Nado counts $1,000'); expect(await createNado(ask('pool', s => { s.subaccounts.subaccounts = []; }), one, now)(NOBODY)).toMatchObject({ status: 'ok', accounts: [] });
  });
});

describe('Polymarket Perps', () => {
  const ask = (change: (x: Saved['polymarket']) => void = () => {}): Ask => async <T,>(url: string) => { const s = structuredClone(saved.polymarket); change(s); return (url.includes('portfolio') ? s.portfolio : url.endsWith('instruments') ? s.instruments : s.tickers) as T; };
  it('takes the total from the exchange, splits it into money and results, and works the limits out', async () => {
    const r = await createPolymarket(ask(), async () => 0.9996, now)(saved.polymarket.account), a = r.accounts[0]!; expect(r).toMatchObject({ status: 'ok', warnings: [] }); expect(a.equityUsd).toBeCloseTo(Number(saved.polymarket.portfolio.equity) * 0.9996, 4); expect(a.ownTotalUsd).toBeNull(); expect(a.coins).toMatchObject([{ symbol: 'PUSD', stable: true, priceUsd: 0.9996 }]);
    const btc = a.trades.find(t => t.coin === 'BTC')!, nvda = a.trades.find(t => t.coin === 'NVDA')!; expect(btc).toMatchObject({ side: 'short', kind: 'crypto', isolatedUsd: null, fundingUsd: null }); expect(btc.maintenanceUsd! / btc.sizeUsd).toBeCloseTo(0.01); expect(nvda.kind).toBe('other'); expect(btc.priceUsd).toBeCloseTo((btc.entryPrice! - btc.markPrice) * btc.size, 4);
  });
  it('is silent about an unknown wallet and says when a limit is missing', async () => {
    expect(await createPolymarket(async () => { throw new Refused(400, '{"error":"account not found"}'); }, one, now)(NOBODY)).toMatchObject({ status: 'ok', accounts: [] }); await expect(createPolymarket(async () => { throw new Refused(500, 'broken'); }, one, now)(NOBODY)).rejects.toThrow('500');
    const blind = await createPolymarket(ask(s => { s.instruments = []; }), one, now)(saved.polymarket.account); expect(blind.status).toBe('partial'); expect(exchangeRooms(blind.accounts[0]!).label).toBe('unknown');
  });
});
