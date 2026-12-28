import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createArcus } from '../server/exchanges/arcus';
import { createAster } from '../server/exchanges/aster';
import { createAsk, Refused, type Ask } from '../server/exchanges/client';
import { createDollarPrices } from '../server/exchanges/dollar-coins';
import { createLighter } from '../server/exchanges/lighter';
import { createExchangesReader } from '../server/exchanges/reader';
import type { ChainClient } from '../server/rpc';
import { closeAt, exchangeRooms, exchangeTotals, type ExchangeResult } from '../src/exchanges';
// Answers of the exchanges for public wallets on 25 December 2026 (docs/derivatives/derivatives-specification.md, test wallets 2, 7, 11 and 20).
const saved = JSON.parse(readFileSync(new URL('./fixtures/exchanges.json', import.meta.url), 'utf8')), NOW = Date.UTC(2026, 11, 25, 9);
const WALLET = '0x0f0c0e2ce67fa41eb4d2948f2fbcf6013b3b1403', copy = <T,>(x: T): T => structuredClone(x);
const one = async () => 1, prices: Record<string, number> = { USDC: 0.9998, USDG: 1.0001, USDT: 0.9993, USD1: 0.9995 }, dollar = async (symbol: string) => prices[symbol] ?? null;
/** Answers by a part of the address, the longest fitting one first. Anything else is a question the test did not expect. */
const answers = (all: Record<string, unknown>, asked: string[] = []): Ask => async <T,>(url: string) => {
  asked.push(url); const key = Object.keys(all).filter(k => url.includes(k)).sort((a, b) => b.length - a.length)[0]; if (!key) throw new Error(`Not expected: ${url}`);
  const found = all[key]; if (found instanceof Error) throw found; return copy(found) as T;
};
const lighterAnswers = (more: Record<string, unknown> = {}) => ({ 'by=l1_address': saved.lighter.account, 'value=281474976624800': saved.lighter.staking, publicPoolsMetadata: saved.lighter.llp, systemConfig: saved.lighter.system, orderBookDetails: saved.lighter.markets, assetDetails: saved.lighter.assets, 'funding-rates': saved.lighter.funding, 'pnl?': saved.lighter.pnl, ...more });

describe('Lighter', () => {
  it('gives the exchange’s own total, its price of a forced close, and pool and stake beside it', async () => {
    const r = await createLighter('lighter', answers(lighterAnswers()), one, () => NOW)(WALLET), a = r.accounts[0]!, t = a.trades[0]!;
    expect(r).toMatchObject({ status: 'ok', warnings: [] }); expect(r.accounts).toHaveLength(1); expect(a.equityUsd).toBeCloseTo(188_282.31, 1); expect(Math.abs(a.equityUsd - a.ownTotalUsd!)).toBeLessThan(0.01);
    expect(t).toMatchObject({ market: 'WTI', side: 'short', kind: 'other', isolatedUsd: null, leverage: 20 }); expect(t.maintenanceUsd! / t.sizeUsd).toBeCloseTo(0.03); expect(t.fundingUsd).toBeLessThan(0);
    // DeFiMon's formula for the whole account and Lighter's own price for the one trade are the same.
    expect(closeAt(a, { ...t, closePrice: null })!.price).toBeCloseTo(t.closePrice!, 4); expect(exchangeRooms(a).rises).toBeCloseTo(t.closePrice! / t.markPrice - 1, 6); expect(exchangeRooms(a).label).toBe('watch');
    const [stake, pool] = r.shares; expect(stake).toMatchObject({ name: 'Staked LIT', kind: 'stake', symbol: 'LIT', wayOut: '3 days after you ask for it', notes: ['119.24 LIT of it are rewards.'] }); expect(stake!.amount).toBeCloseTo(12_819.78, 1);
    // Trading money and coins of the pool, never the trading money alone (4.5% less).
    expect(pool).toMatchObject({ name: 'Lighter’s own pool (LLP)', kind: 'pool', paidUsd: 97_865.534183, wayOut: '5 minutes after paying in' }); expect(pool!.valueUsd).toBeCloseTo(99_999, -2); expect(pool!.resultUsd).toBeCloseTo(pool!.valueUsd! - pool!.paidUsd!);
    expect(a.month!.days).toBeGreaterThanOrEqual(29); expect(exchangeTotals([r]).valueUsd).toBeCloseTo(a.equityUsd + stake!.valueUsd! + pool!.valueUsd!);
  });
  it('says what the market trades in a day, and how far its price is from the price outside', async () => {
    const markets = copy(saved.lighter.markets); for (const m of markets.order_book_details) Object.assign(m, { daily_quote_token_volume: 1_000_000, mark_price: '58.29', index_price: '57.15' });
    const of = async (list: unknown) => (await createLighter('lighter', answers(lighterAnswers({ orderBookDetails: list })), dollar, () => NOW)(WALLET)).accounts[0]!.trades[0]!.facts!;
    const facts = await of(markets); expect(facts.day).toBeCloseTo(999_800); expect(facts.apart).toBeCloseTo(0.02, 3); expect(await of(saved.lighter.markets)).toEqual({ day: null, apart: null });
  });
  it('never takes the dollar coin as $1', async () => {
    const r = await createLighter('lighter', answers(lighterAnswers()), dollar, () => NOW)(WALLET); expect(r.accounts[0]!.equityUsd).toBeCloseTo(188_282.31 * 0.9998, 0);
    await expect(createLighter('lighter', answers(lighterAnswers()), async () => null, () => NOW)(WALLET)).rejects.toThrow('No dollar price');
  });
  it('reads the second exchange on Robinhood Chain with 24 trades that share their margin', async () => {
    const s = saved.robinhood, asked: string[] = [], r = await createLighter('lighter-robinhood', answers({ 'by=l1_address': s.account, orderBookDetails: s.markets, assetDetails: s.assets, 'funding-rates': s.funding, 'pnl?': new Error('busy') }, asked), one, () => NOW)(WALLET), a = r.accounts[0]!;
    expect(asked.every(u => u.startsWith('https://api.rh.lighter.xyz/'))).toBe(true); expect(a.trades).toHaveLength(24); expect(a.equityUsd).toBeCloseTo(90_477.3, 1); expect(a.month).toBeNull(); expect(r.status).toBe('ok');
    const rooms = exchangeRooms(a); expect(rooms.rises).toBeGreaterThan(0.09); expect(rooms.allWrong).toBeLessThan(0.06); expect(rooms.pools).toHaveLength(1);
    for (const t of a.trades.filter(t => t.closePrice)) expect(closeAt(a, { ...t, closePrice: null })!.price / t.closePrice!).toBeCloseTo(1, 4);
  });
  it('keeps money of an isolated trade apart and counts it once', async () => {
    const account = copy(saved.lighter.account); Object.assign(account.accounts[0].positions[0], { margin_mode: 1, allocated_margin: '50000.000000' }); account.accounts[0].total_asset_value = String(Number(account.accounts[0].total_asset_value) + 50_000); account.accounts[0].shares = [];
    const r = await createLighter('lighter', answers(lighterAnswers({ 'by=l1_address': account })), one, () => NOW)(WALLET), a = r.accounts[0]!, t = a.trades[0]!;
    expect(t.isolatedUsd).toBeCloseTo(t.valueUsd); expect(t.valueUsd).toBeCloseTo(50_000 + t.priceUsd!); expect(r.warnings).toEqual([]); expect(exchangeRooms(a).pools).toEqual([]); expect(exchangeRooms(a).rises).toBeCloseTo((t.closePrice! - t.markPrice) / t.markPrice);
  });
  it('says nothing about a wallet without an account, and names what it could not read', async () => {
    const none = createLighter('lighter', answers({ 'by=l1_address': new Refused(400, '{"code":21100,"message":"account not found"}') }), one); expect(await none(WALLET)).toMatchObject({ status: 'ok', accounts: [], shares: [] });
    await expect(createLighter('lighter', answers({ 'by=l1_address': new Refused(500, 'x') }), one)(WALLET)).rejects.toThrow();
    const broken = await createLighter('lighter', answers(lighterAnswers({ publicPoolsMetadata: { public_pools: [{ ...saved.lighter.llp.public_pools[0], account_index: 5 }] } })), one, () => NOW)(WALLET);
    expect(broken.status).toBe('partial'); expect(broken.shares[1]).toMatchObject({ valueUsd: null }); expect(broken.warnings).toEqual(['A pool share could not be valued. It is left out of the total.']);
    const wrong = copy(saved.lighter.account); wrong.accounts[0].total_asset_value = '100000'; const r = await createLighter('lighter', answers(lighterAnswers({ 'by=l1_address': wrong })), one, () => NOW)(WALLET);
    expect(r.status).toBe('partial'); expect(r.warnings[0]).toContain('Lighter counts $100,000 for the same account, DeFiMon $188,282');
  });
  it('takes the manager’s part off a pool share only from its profit', async () => {
    const pool = (operator_fee: string) => ({ public_pools: [{ ...saved.lighter.llp.public_pools[0], operator_fee }] }), read = async (fee: string) => (await createLighter('lighter', answers(lighterAnswers({ publicPoolsMetadata: pool(fee) })), one, () => NOW)(WALLET)).shares[1]!;
    const plain = await read('0.0000'), cut = await read('10.0000'); expect(plain.valueUsd! - cut.valueUsd!).toBeCloseTo(plain.resultUsd! / 10); expect(cut.notes).toEqual(['After the manager\'s 10% of the profit.']);
  });
});

describe('Aster', () => {
  const all = (balance: unknown = saved.aster.balance) => ({ 'tapi.asterdex.com': balance, exchangeInfo: saved.aster.exchangeInfo, premiumIndex: saved.aster.premiumIndex, fundingInfo: saved.aster.fundingInfo, brackets: saved.aster.brackets, assetIndex: saved.aster.assetIndex, 'ticker/price': [] });
  it('says nothing about an address that never opened an account', async () => {
    expect(await createAster(answers(all({ id: 1, jsonrpc: '2.0', error: { code: -32603, message: 'The account does not exist, please open a futures account.' } })), one)(WALLET)).toMatchObject({ status: 'ok', warnings: [], accounts: [], shares: [] });
    await expect(createAster(answers(all({ id: 1, jsonrpc: '2.0', error: { code: -32000, message: 'Internal error' } })), one)(WALLET)).rejects.toThrow('no account');
  });
  it('counts a negative balance as a loan and works prices out', async () => {
    const r = await createAster(answers(all()), dollar, () => NOW)(WALLET), a = r.accounts[0]!; expect(r).toMatchObject({ status: 'ok', warnings: [] }); expect(a.trades).toHaveLength(29);
    const loan = a.coins.find(c => c.symbol === 'USD1')!; expect(loan.amount).toBeLessThan(0); expect(loan.valueUsd).toBeCloseTo(loan.amount * 0.9995); expect(loan.backs).toBeCloseTo(1.01);
    const tao = a.trades.find(t => t.market === 'TAOUSDT')!; expect(tao).toMatchObject({ side: 'short', kind: 'crypto', coin: 'TAO', fundingUsd: null, closePrice: null, leverage: null }); expect(tao.entryPrice! - tao.markPrice).toBeCloseTo(tao.valueUsd / tao.size, 6);
    expect(a.trades.find(t => t.market === 'METAUSD1')).toMatchObject({ side: 'long', kind: 'other' }); expect(a.equityUsd).toBeCloseTo(a.coins.reduce((s, c) => s + c.valueUsd!, 0) + a.trades.reduce((s, t) => s + t.valueUsd, 0));
    expect(a.trades.every(t => t.maintenanceUsd! > 0 && t.maintenanceUsd! < t.sizeUsd)).toBe(true);
  });
  it('leaves vouchers out, values coins beside the trades and says what has no price', async () => {
    const balance = { result: { accountPrivacy: 'disabled', perpAssets: [{ asset: 'AFEE', walletBalance: 500 }, { asset: 'ASTER', walletBalance: 100 }], spotAssets: [{ asset: 'NOPE', walletBalance: 7 }], positions: [], staking: { totalStakedAmount: '10', totalUnclaimedRewards: null } } };
    const r = await createAster(answers(all(balance)), dollar, () => NOW)(WALLET); expect(r.accounts[0]!.coins.map(c => c.symbol)).toEqual(['ASTER', 'NOPE']); expect(r.accounts[0]!.coins[0]).toMatchObject({ backs: 0.8, stable: false }); expect(r.accounts[0]!.coins[1]!.valueUsd).toBeNull();
    expect(r.status).toBe('partial'); expect(r.warnings).toEqual(['No price for NOPE. It is left out of the total.']); expect(r.shares).toMatchObject([{ name: 'Staked ASTER', amount: 10 }]); expect(r.shares[0]!.valueUsd).toBeCloseTo(4.064, 2);
  });
  it('is silent about a private account, which looks like no account', async () => { const asked: string[] = []; expect(await createAster(answers(all({ result: { accountPrivacy: 'enabled' } }), asked), dollar)(WALLET)).toMatchObject({ status: 'ok', accounts: [], warnings: [] }); expect(asked).toHaveLength(1); });
});

describe('Arcus', () => {
  const none = new Refused(404, '{"error":"this account has no activity yet"}'), stranger = new Refused(403, '{"error":"address not on access whitelist"}'), PTOKEN = '0x4472C69d299382F8847ebCE4FC6Ed8e295510E3e';
  const chain = (held = 0n) => () => ({ readContract: async () => held ? 1n : 0n, multicall: async ({ contracts }: { contracts: { functionName: string }[] }) => contracts.map(c => c.functionName === 'pTokenAt' ? PTOKEN : c.functionName === 'symbol' ? 'pBTC3x' : c.functionName === 'decimals' ? 18 : c.functionName === 'totalSupply' ? 1000n * 10n ** 18n : held) }) as unknown as ChainClient;
  const all = (more: Record<string, unknown> = {}) => ({ 'accountIndex=0': saved.arcus.account, 'accountIndex=': none, 'v1/markets': saved.arcus.markets, spotAssets: saved.arcus.spotAssets, 'v1/portfolio?address=': saved.arcus.portfolio, ...more });
  it('adds the funding that Arcus leaves out and compares the rest', async () => {
    const r = await createArcus(answers(all()), one, chain(), () => NOW)(WALLET), a = r.accounts[0]!, waits = Object.values<{ cumulativeFunding: { sinceChange: string } }>(saved.arcus.account.positions).reduce((s, p) => s + Number(p.cumulativeFunding.sinceChange), 0);
    expect(r).toMatchObject({ status: 'ok', warnings: [] }); expect(a.waitingUsd).toBeCloseTo(waits); expect(a.equityUsd - waits).toBeCloseTo(Number(saved.arcus.account.equity), 1);
    expect(a.coins.find(c => c.symbol === 'NVDA')).toMatchObject({ backs: 0.85, stable: false, address: '0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec' }); expect(a.trades.every(t => t.closePrice === null && t.maintenanceUsd! > 0)).toBe(true);
    expect(a.month).toMatchObject({ days: 30 }); expect(a.month!.resultUsd).toBeCloseTo(-156_275.66, 1);
  });
  it('reads a pToken through the account behind it, not through its contract', async () => {
    const token = { ...copy(saved.arcus.account), isVault: true, netQuoteBalance: '-40000', equity: '30000', spotPositions: {}, positions: { 1: { marketId: 1, marketDisplayName: 'BTC-USD', side: 'LONG', size: '1.4', averageEntryPrice: '45000', cumulativeFunding: { sinceChange: '10' }, leverage: '3', marginMode: 'CROSS', borrowedCapital: '-63000', marginUsed: '0', unrealizedPnl: '7000', markPx: '50000' } } };
    const markets = { markets: [{ marketId: 1, baseAsset: 'BTC', category: 'CRYPTO', maintenanceMarginFraction: '0.02', fundingRate: '0.00001' }] };
    const r = await createArcus(answers({ [`address=${WALLET}`]: stranger, [`address=${PTOKEN}`]: token, 'v1/markets': markets }), one, chain(200n * 10n ** 18n), () => NOW)(WALLET), s = r.shares[0]!;
    expect(r.accounts).toEqual([]); expect(s).toMatchObject({ name: 'pBTC3x', kind: 'vault', amount: 200, coin: 'BTC' }); expect(s.valueUsd).toBeCloseTo(30_010 / 5); expect(s.bet).toMatchObject({ coin: 'BTC', side: 'long', sizeUsd: 14_000 }); expect(s.bet!.room).toBeCloseTo((30_010 - 1_400) / (70_000 - 1_400), 6);
  });
  it('does not count the account of a pToken as the wallet’s own', async () => { expect((await createArcus(answers(all({ 'accountIndex=0': { ...saved.arcus.account, isVault: true } })), one, chain())(WALLET)).accounts).toEqual([]); });
});

describe('asking exchanges', () => {
  const fine = async (): Promise<ExchangeResult> => ({ exchange: 'lighter', url: '', status: 'ok', updatedAt: '', warnings: [], accounts: [], shares: [] });
  it('names an exchange that fails or is too slow, holds up nothing, and leaves empty ones out', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), asked: string[] = [];
    const read = createExchangesReader({ lighter: fine, aster: async a => { asked.push(a); throw new Error('down'); }, arcus: () => new Promise(() => {}) }, 20), found = await read(WALLET.toUpperCase().replace('0X', '0x')); warn.mockRestore();
    expect(found.map(r => [r.exchange, r.status])).toEqual([['aster', 'error'], ['arcus', 'error']]); expect(asked).toEqual([WALLET]); expect(exchangeTotals(found)).toMatchObject({ partial: true, open: false, valueUsd: 0 });
  });
  it('gives an exchange as long as the rest of the wallet check takes, and no longer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), late = async () => { await new Promise(r => setTimeout(r, 40)); return { ...await fine(), warnings: ['late'] }; }; let done = () => {};
    const read = createExchangesReader({ lighter: late, arcus: () => new Promise(() => {}) }, 5), busy = new Promise<void>(r => { done = r; }), answer = read(WALLET, busy); setTimeout(() => done(), 80); const found = await answer; warn.mockRestore();
    expect(found.map(r => [r.exchange, r.status])).toEqual([['lighter', 'ok'], ['arcus', 'error']]);
  });
  it('tries again only when that can help, and sends the address alone', async () => {
    let n = 0; const calls: RequestInit[] = [], fetcher = (async (_: string, init: RequestInit) => { calls.push(init); return ++n < 3 ? new Response('busy', { status: 429 }) : Response.json({ ok: true }); }) as unknown as typeof fetch;
    expect(await createAsk(fetcher, [1, 1])('https://x.test', { a: 1 })).toEqual({ ok: true }); expect(n).toBe(3); expect(Object.keys(calls[0]!.headers!)).toEqual(['Accept', 'Content-Type']);
    let m = 0; await expect(createAsk((async () => { m++; return new Response('no', { status: 404 }); }) as unknown as typeof fetch, [1, 1])('https://x.test')).rejects.toBeInstanceOf(Refused); expect(m).toBe(1);
  });
  it('looks a dollar coin up and never guesses', async () => {
    const llama = (async () => Response.json({ coins: { 'ethereum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': { price: 0.93, confidence: 0.99, timestamp: Date.now() / 1000 } } })) as unknown as typeof fetch;
    expect(await createDollarPrices(async () => new Map(), llama)('USDC')).toBe(0.93);
    let n = 0; const once = (async (...args: Parameters<typeof fetch>) => { if (!n++) throw new Error('busy'); return llama(...args); }) as typeof fetch; expect(await createDollarPrices(async () => new Map(), once)('USDC')).toBe(0.93);
    expect(await createDollarPrices(async () => { throw new Error('x'); }, (async () => new Response('', { status: 500 })) as unknown as typeof fetch)('USDC')).toBeNull(); expect(await createDollarPrices()('NOPE')).toBeNull();
  });
});
