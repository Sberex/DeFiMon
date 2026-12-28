import { expect, it, vi } from 'vitest';
import { limitsOf, neededHealth, outlookFacts, raisedRisk, raisedText, riskOutlook } from '../src/risk-outlook';
import { parseAppConfig, riskLevelBands, riskLimits } from '../src/app-config';
import config from '../config/config.json';
import { createPastPrices, priceSource, withOutlook } from '../server/risk-outlook';
import { applyPeggedRisk } from '../server/risk';
import type { Asset, Position, ProtocolResult } from '../src/types';

// The coins of this setting are the owner's choice, so the tests bring their own.
vi.mock('../src/app-config', async original => ({ ...await original<typeof import('../src/app-config')>(), alsoPegged: new Set(['BNB']) }));

const WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', WBTC = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', AAVE = '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9';
const asset = (symbol: string, address: string, more: Partial<Asset>): Asset => ({ symbol, address, supplied: 0, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, ...more });
const loan = (healthFactor: number, rate: number | null = 0.05, more: Partial<Position> = {}): Position => ({ id: 'a', label: 'WETH / USDC', suppliedUsd: 2_000, debtUsd: 1_000, healthFactor, risk: 'lower', notes: [],
  assets: [asset('WETH', WETH, { supplied: 1, priceUsd: 2_000, collateral: true, liquidationThreshold: 0.8 }), asset('USDC', USDC, { borrowed: 1_000, borrowRate: rate === null ? undefined : { apr: rate, source: 'test', note: '' } as Asset['borrowRate'] })], ...more });
const protocol = (...positions: Position[]): ProtocolResult[] => [{ id: 'aave-v3', name: 'Aave v3', status: 'ok', coverage: '', positions } as ProtocolResult];
/** A price for each of `days` days. */
const series = (days: number, price: (day: number) => number) => new Map(Array.from({ length: days }, (_, day) => [day, price(day)]));

it('turns interest into days and into the health factors where the labels start', () => {
  const o = riskOutlook(loan(1.05, 1), [])!;
  // ln(1.05) at 100% a year.
  expect(o.interestDays).toBeCloseTo(365 * Math.log(1.05));
  expect(o.limits.highBelow).toBeCloseTo(Math.max(riskLevelBands.standard.highBelow, Math.exp(7 / 365)));
  // What the collateral earns by itself is time gained, and an unknown rate is never guessed.
  const earning = loan(1.05, 0.05); earning.assets[0]!.intrinsicSupplyRate = { apr: 0.06 } as Asset['intrinsicSupplyRate'];
  expect(riskOutlook(earning, [])!.interestDays).toBeNull();
  expect(riskOutlook(loan(1.05, null), [])).toBeNull();
  expect(riskOutlook(loan(1), [])).toBeNull();
});

it('raises a pegged loan that interest closes within a week to High risk, and within a month to Watch closely', () => {
  // The case that raised the question: health factor 1.148 "Lower risk" with a loan at 721% a year.
  const days = (healthFactor: number, rate: number) => { const p = loan(healthFactor, rate, { riskBands: 'pegged' }), o = riskOutlook(p, [])!; return [raisedRisk('lower', healthFactor, o.limits), Math.floor(o.interestDays!)]; };
  expect(days(1.148, 7.21)).toEqual(['high', 6]);
  expect(days(1.148, 2)).toEqual(['watch', 25]);
  expect(days(1.148, 0.05)).toEqual(['lower', 1_007]);
});

it('counts the weeks in which past prices would have closed a loan', () => {
  // One fall of 20% on day 50 is inside the seven weeks that start on days 43 to 49.
  const prices = series(108, day => day < 50 ? 100 : 80), needed = neededHealth([{ weight: 1, prices }], [{ weight: 1, prices: null }]);
  expect(needed).toHaveLength(102); expect(needed.filter(n => n > 1)).toHaveLength(7); expect(needed[0]).toBeCloseTo(1.25);
  // The same coin on both sides can't move apart, and dollars don't move at all.
  expect(neededHealth([{ weight: 1, prices }], [{ weight: 3, prices }]).every(n => n === 1)).toBe(true);
  expect(neededHealth([{ weight: 1, prices: null }], [{ weight: 1, prices: null }])).toEqual([]);
  // Half of the collateral falls 20%, so the whole falls 10%.
  expect(neededHealth([{ weight: 5, prices }, { weight: 5, prices: null }], [{ weight: 1, prices: null }])[0]).toBeCloseTo(1 / 0.9);
  // A borrowed coin that rises is as dangerous as collateral that falls.
  expect(neededHealth([{ weight: 1, prices: null }], [{ weight: 1, prices: series(108, day => day < 50 ? 100 : 150) }])[0]).toBeCloseTo(1.5);
});

it('makes a label stricter and never milder', () => {
  const weeks = Array.from({ length: 1_000 }, (_, i) => i < 100 ? 1.4 : 1), found = riskOutlook(loan(1.35), weeks)!;
  expect(found.past!.share).toBeCloseTo(0.1); expect(found.limits.highBelow).toBeCloseTo(1.4);
  expect(raisedRisk('lower', 1.35, found.limits)).toBe('high'); expect(raisedRisk('lower', 1.45, found.limits)).toBe('lower');
  // 1% of the weeks is enough for Watch closely, less is not.
  const rare = (closing: number) => { const p = loan(1.35), o = riskOutlook(p, Array.from({ length: 1_000 }, (_, i) => i < closing ? 1.4 : 1))!; return raisedRisk('lower', 1.35, o.limits); };
  expect([rare(9), rare(10), rare(99), rare(100)]).toEqual(['lower', 'watch', 'watch', 'high']);
  // Calm prices don't lower a label that the bands give.
  const calm = riskOutlook(loan(1.05), Array.from({ length: 1_000 }, () => 1))!;
  expect(calm.limits.highBelow).toBeGreaterThanOrEqual(riskLevelBands.standard.highBelow); expect(raisedRisk('high', 1.05, calm.limits)).toBe('high');
  for (const label of ['no-debt', 'unknown', 'liquidatable'] as const) expect(raisedRisk(label, 1.01, found.limits)).toBe(label);
  // Too short a past says nothing.
  expect(riskOutlook(loan(1.35), weeks.slice(0, riskLimits.leastPastDays - 1))!.past).toBeUndefined();
});

it('adds the facts, the label and the reason to every loan of a wallet', async () => {
  // ETH that loses a third every second month.
  const falling = series(730, day => day % 60 < 50 ? 3_000 : 2_000), asked: string[] = [], past = async (coin: string) => { asked.push(coin); return falling; };
  const [result] = await withOutlook(protocol(loan(1.45), loan(1.6), loan(1.45, 0.05, { risk: 'unknown', healthFactor: null })), 'ethereum', past), [near, far, unknown] = result!.positions;
  expect(near).toMatchObject({ risk: 'high', riskOutlook: { raisedFrom: 'lower' } });
  expect(raisedText(near!)).toMatch(/^In 1\d% of the weeks of the last two years, prices moved so far that this loan would have been closed\.$/); expect(near!.notes.at(-1)).toContain(raisedText(near!));
  expect(limitsOf(near!).highBelow).toBeCloseTo(1.5);
  expect(far!.risk).toBe('lower'); expect(far!.notes).toEqual([]); expect(raisedText(far!)).toBeNull(); expect(outlookFacts(far!.riskOutlook).map(f => f.value)).toEqual(['In over 2 years', 'None']);
  expect(unknown!.riskOutlook).toBeUndefined();
  // The dollar is not asked for, and no question holds anything but a coin.
  expect(new Set(asked)).toEqual(new Set(['coingecko:ethereum']));
});

it('leaves the label alone where prices are missing or late, and never asks for those of a pegged loan', async () => {
  const none = await withOutlook(protocol(loan(1.31)), 'ethereum', async () => null); expect(none[0]!.positions[0]).toMatchObject({ risk: 'lower' }); expect(none[0]!.positions[0]!.riskOutlook!.past).toBeUndefined();
  const late = await withOutlook(protocol(loan(1.31)), 'ethereum', () => new Promise(() => {}), 5); expect(late[0]!.positions[0]!.risk).toBe('lower');
  const past = vi.fn(async () => null); await withOutlook(protocol(loan(1.02, 0.05, { riskBands: 'pegged' })), 'ethereum', past); expect(past).not.toHaveBeenCalled();
});

it('gives staked BNB the pegged limits where past prices are known, and lets these raise the label', async () => {
  const WBNB = '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', slisBNB = '0xb0b84d294e0c75a6abe60171b70edeb2efd14a1b', bands = riskLevelBands;
  const staked = (healthFactor: number, debt = asset('WBNB', WBNB, { borrowed: 0.9, priceUsd: 600 })) => applyPeggedRisk(loan(healthFactor, null, { risk: healthFactor < bands.standard.highBelow ? 'high' : healthFactor < bands.standard.watchBelow ? 'watch' : 'lower',
    assets: [asset('slisBNB', slisBNB, { supplied: 1, priceUsd: 620, collateral: true, liquidationThreshold: 0.95 }), debt] }), 'bsc');
  // Nothing milder before the past prices are read, but the coins are known to belong together.
  const early = staked(1.08); expect(early).toMatchObject({ risk: 'high', pegFamily: 'BNB' }); expect(early.riskBands).toBeUndefined(); expect(early.notes).toEqual([]);
  expect(applyPeggedRisk({ ...early, pegFamily: undefined, assets: [early.assets[0]!, asset('USDT', '0x55d398326f99059ff775485246999027b3197955', { borrowed: 500 })] }, 'bsc').pegFamily).toBeUndefined();
  const wbnb = series(730, day => 600 + day % 50), read = async (p: Position, slis: ReadonlyMap<number, number> | null) => (await withOutlook(protocol(p), 'bsc', async coin => coin.endsWith(WBNB) ? wbnb : slis))[0]!.positions[0]!;
  // Both move together: the pegged limits alone.
  const calm = series(730, day => (600 + day % 50) * (1.03 + day / 20_000)), safe = await read(early, calm);
  expect(safe).toMatchObject({ risk: 'lower', riskBands: 'pegged', pegFamily: 'BNB', riskOutlook: { past: { share: 0 } } }); expect(safe.riskOutlook!.raisedFrom).toBeUndefined();
  expect(safe.notes).toHaveLength(1); expect(safe.notes[0]).toContain('all follow BNB'); expect(limitsOf(safe)).toEqual(bands.pegged);
  // The staked coin loses 12% against BNB every hundred days: such weeks raise the label, and the limits say where it starts.
  const shaky = await read(early, series(730, day => (600 + day % 50) * (day % 100 < 3 ? 0.88 : 1)));
  expect(shaky).toMatchObject({ riskBands: 'pegged', riskOutlook: { raisedFrom: 'lower' } }); expect(['watch', 'high']).toContain(shaky.risk); expect(limitsOf(shaky).watchBelow).toBeGreaterThan(1.1);
  // Prices that are missing, or go back too few days, leave the usual limits.
  for (const slis of [null, series(riskLimits.leastPastDays - 30, () => 610)]) { const p = await read(early, slis); expect(p.risk).toBe('high'); expect(p.riskBands).toBeUndefined(); expect(limitsOf(p).highBelow).toBeGreaterThanOrEqual(bands.standard.highBelow); }
  // A market that the lender closed stays Liquidatable.
  expect((await read({ ...early, risk: 'liquidatable', closableAnyTime: true }, calm)).risk).toBe('liquidatable');
});

it('follows BTC and ETH for coins that stand for them, and a coin’s own price otherwise', () => {
  expect(priceSource({ address: WBTC, symbol: 'WBTC' }, 'ethereum')).toBe('coingecko:bitcoin'); expect(priceSource({ address: WETH, symbol: 'WETH' }, 'ethereum')).toBe('coingecko:ethereum');
  expect(priceSource({ address: USDC, symbol: 'USDC' }, 'ethereum')).toBeNull(); expect(priceSource({ address: AAVE, symbol: 'AAVE' }, 'ethereum')).toBe(`ethereum:${AAVE}`);
  // The coin of a network itself is asked for under its wrapped form.
  expect(priceSource({ address: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', symbol: 'AVAX' }, 'avalanche')).toBe('avax:0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7');
});

it('reads a coin once a day, in questions the service can answer', async () => {
  let now = Date.UTC(2026, 11, 26), fail = false;
  const fetcher = vi.fn(async (url: string | URL | Request) => { if (fail) return new Response('', { status: 500 }); const { pathname, searchParams } = new URL(String(url)), coin = decodeURIComponent(pathname.split('/').pop()!), start = Number(searchParams.get('start')), span = Number(searchParams.get('span')); expect(span).toBeLessThanOrEqual(500);
    return Response.json({ coins: { [coin]: { prices: Array.from({ length: span }, (_, i) => ({ timestamp: start + i * 86_400, price: 100 + i })) } } }); });
  const past = createPastPrices(fetcher as typeof fetch, () => now), first = await past('coingecko:bitcoin');
  expect(first!.size).toBeGreaterThanOrEqual(riskLimits.pastDays); const asked = fetcher.mock.calls.length;
  await past('coingecko:bitcoin'); expect(fetcher).toHaveBeenCalledTimes(asked);
  now += 86_400_001; await past('coingecko:bitcoin'); expect(fetcher).toHaveBeenCalledTimes(asked * 2);
  // A failure is no answer, and is asked again soon.
  fail = true; expect(await past('coingecko:ethereum')).toBeNull(); fail = false; expect(await past('coingecko:ethereum')).toBeNull(); now += 61_000; expect((await past('coingecko:ethereum'))!.size).toBeGreaterThan(0);
});

it('checks the settings', () => {
  const settings = (stricter: object) => () => parseAppConfig({ ...config, riskLevels: { ...riskLevelBands, stricter } });
  expect(settings({ ...riskLimits, watchPastWeeksPercent: riskLimits.highPastWeeksPercent + 1 })).toThrow(/watchPastWeeksPercent/); expect(settings({ ...riskLimits, pastDays: 0 })).toThrow(/pastDays/);
  const coins = (alsoPegged?: unknown) => parseAppConfig({ ...config, riskLevels: { ...riskLevelBands, alsoPegged } }).alsoPegged;
  expect(coins(['SOL'])).toEqual(['SOL']); expect(coins()).toEqual([]); expect(() => coins('SOL')).toThrow(/alsoPegged/); expect(() => coins(['staked sol'])).toThrow(/alsoPegged/);
});
