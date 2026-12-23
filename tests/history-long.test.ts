import { describe, expect, it } from 'vitest';
import { loadPrices, type OwnTrades, type TokenUse } from '../server/tx-history/prices';
import { createChainReads, type ChainReads } from '../server/tx-history/chain-reads';
import { firstTransactionTime } from '../server/tx-history/first-transaction';
import { createRpc, RpcError, type Rpc } from '../server/tx-history/rpc';
import { createKeptReads } from '../server/tx-history/kept-reads';
import { loadTransactions } from '../server/tx-history/scan';
import { txDetail } from '../server/tx-history/tx-detail';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMonthBlocks } from '../server/tx-history/month-blocks';
import { eventsByTopic } from '../server/tx-history/abi';
import { interpretTransaction } from '../server/tx-history/interpret';
import { isAaveV2 } from '../server/tx-history/labels';
import { dayFormat } from '../src/history-format';
import { isLong, selectPeriod, yearColumns, yearsOf } from '../src/history-period';
import { historyLimitText } from '../src/HistoryScheduleControl';
import { UnseenPlaces } from '../src/HistoryStatement';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { WalletMonthsReport } from '../src/wallet-months';
import { encodeAbiParameters, encodeEventTopics, type AbiEvent } from 'viem';

const DAY = 86_400, at = (iso: string) => Date.parse(iso) / 1000, WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
/** DefiLlama as it is: a price for every asked time a coin has one, and a list of what was asked. */
function llama(price: (key: string, t: number) => number | null) {
  const asked: { period: string; keys: string[]; from: number; span: number }[] = [];
  const fetcher = (async (url: string) => {
    const u = new URL(url), period = u.searchParams.get('period')!, step = { '1h': 3600, '4h': 14_400, '1d': DAY }[period]!, from = Number(u.searchParams.get('start')), span = Number(u.searchParams.get('span')), keys = decodeURIComponent(u.pathname.split('/chart/')[1]!).split(',');
    asked.push({ period, keys, from, span });
    return Response.json({ coins: Object.fromEntries(keys.map(k => [k, { prices: Array.from({ length: span }, (_, i) => from + i * step).flatMap(t => { const p = price(k, t); return p === null ? [] : [{ timestamp: t, price: p }]; }) }])) });
  }) as unknown as typeof fetch;
  return { fetcher, asked };
}
const noReads = () => ({ erc4626Asset: async () => null, convertToAssets: async () => null, latestAnswer: async () => null, stEthPerToken: async () => null, shareAssets: async () => null, token: async (a: string) => ({ address: a, symbol: 'T', decimals: 18 }) }) as unknown as ChainReads;

describe('prices of a history of many years', () => {
  const OLD = `0x${'a1'.repeat(20)}`, start = at('2017-07-01'), end = at('2026-12-20'), first = at('2020-03-10T12:00:00Z'), last = at('2020-05-20T15:00:00Z');
  const use: TokenUse = new Map([[`ethereum:${OLD}`, { first, last, times: [first, last] }], [`ethereum:${WETH}`, { first: start, last: end, times: [first, last] }]]);
  const price = (key: string, t: number) => key === 'coingecko:ethereum' ? 200 : key.endsWith(OLD) ? t >= at('2020-01-01') ? 1 + (t % DAY) / DAY : null : t >= at('2018-02-01') ? 300 : null;
  it('asks for a coin only while the wallet had it: a price a day, and hours on the days it moved', async () => {
    const { fetcher, asked } = llama(price);
    const book = await loadPrices([['ethereum', OLD], ['ethereum', WETH]], start, end, { wrappedNative: () => WETH, readsFor: noReads, blockAt: async (_n, t) => t, fetcher, use });
    const old = asked.filter(a => a.keys.some(k => k.endsWith(OLD)));
    expect(old.every(a => a.from >= first - 4 * DAY && a.from + a.span * 3600 <= last + 5 * DAY)).toBe(true);
    expect(old.filter(a => a.period === '1h').map(a => a.span)).toEqual([25, 25]); expect(old.some(a => a.period === '4h')).toBe(false);
    // Hourly on the day of the transaction, daily in between, nothing after it was gone.
    expect(book.price('ethereum', OLD, first)).toBeCloseTo(1.5, 2); expect(book.price('ethereum', OLD, at('2020-04-10'))).toBeCloseTo(1, 5); expect(book.price('ethereum', OLD, at('2021-01-01'))).toBeNull();
    // 28 months of hours for the coin still held, not nine years.
    expect(asked.filter(a => a.period === '1h' && a.keys.some(k => k.endsWith(WETH))).reduce((s, a) => s + a.span, 0)).toBeLessThan(810 * 24);
  });
  it('takes ETH’s own price for the years before its wrapped token was quoted', async () => {
    const { fetcher } = llama(price), book = await loadPrices([['ethereum', WETH]], start, end, { wrappedNative: () => WETH, readsFor: noReads, blockAt: async (_n, t) => t, fetcher, use });
    expect(book.price('ethereum', 'native', at('2017-08-15'))).toBe(200); expect(book.price('ethereum', 'native', at('2019-08-15'))).toBe(300);
  });
});

describe('a share of ETH that is hardly quoted', () => {
  const SFRXETH = '0xac3e018457b222d93114458476f3e3416abbe38f', start = at('2022-06-01'), end = at('2026-12-20'), first = at('2023-02-10'), last = at('2025-08-01');
  const reads = () => ({ ...noReads(), convertToAssets: async () => 11n * 10n ** 17n }) as unknown as ChainReads;
  const load = (quote: (t: number) => number | null) => { const { fetcher } = llama((key, t) => key.endsWith(SFRXETH) ? quote(t) : 2000); return loadPrices([['ethereum', SFRXETH], ['ethereum', WETH]], start, end, { wrappedNative: () => WETH, readsFor: reads, blockAt: async (_n, t) => t, fetcher, use: new Map([[`ethereum:${SFRXETH}`, { first, last, times: [first, last] }]]) }); };
  it('is worth its exchange rate while the wallet had it, however few quotes there are', async () => {
    for (const quote of [() => null, (t: number) => t === at('2023-03-01') ? 1500 : null]) expect((await load(quote)).price('ethereum', SFRXETH, at('2024-06-01'))).toBeCloseTo(2200, 6);
  });
  it('keeps the market’s own view of it when there was one', async () => { expect((await load(t => t < at('2024-01-01') ? 2090 : null)).price('ethereum', SFRXETH, at('2024-06-01'))).toBeCloseTo(2090, 6); });
});

describe('a token nobody quotes', () => {
  const SHARE = `0x${'c3'.repeat(20)}`, USD = `0x${'d4'.repeat(20)}`, start = at('2026-06-01'), end = at('2026-07-01'), day = (n: number) => start + n * DAY;
  const load = (trades: OwnTrades) => { const { fetcher } = llama((key, t) => key.endsWith(SHARE) ? null : key.endsWith(USD) ? 1 : 2000 + (t - start) / DAY * 10); return loadPrices([['ethereum', SHARE], ['ethereum', USD], ['ethereum', WETH]], start, end, { wrappedNative: () => WETH, readsFor: noReads, blockAt: async (_n, t) => t, fetcher, trades }); };
  it('is worth what the wallet paid and got for it, moving evenly from the one to the other', async () => {
    // A pool share bought with two coins, and paid back in one.
    const book = await load(new Map([[`ethereum:${SHARE}`, [{ t: day(2), bought: true, amount: 10, per: new Map([[USD, 50], ['native', 0.025]]) }, { t: day(12), bought: false, amount: 10, per: new Map([[USD, 110]]) }]]]));
    expect(book.price('ethereum', SHARE, day(2))).toBeCloseTo(50 + 0.025 * 2020, 3); expect(book.price('ethereum', SHARE, day(12))).toBeCloseTo(110, 3);
    expect(book.price('ethereum', SHARE, day(7))).toBeCloseTo((50 + 0.025 * 2070 + 110) / 2, 3); expect(book.price('ethereum', SHARE, day(20))).toBeNull();
    expect(book.rateSources[`ethereum:${SHARE}`]).toMatch(/wallet itself paid and got/);
  });
  it('stays without a value when it was only bought, or only sold: neither proves what it was worth', async () => {
    for (const bought of [true, false]) expect((await load(new Map([[`ethereum:${SHARE}`, [{ t: day(2), bought, amount: 10, per: new Map([[USD, 50]]) }]]]))).price('ethereum', SHARE, day(2))).toBeNull();
  });
});

describe('old contracts', () => {
  const reply = (body: unknown) => { let calls = 0; return { count: () => calls, fetcher: (async () => { calls++; return Response.json({ jsonrpc: '2.0', id: 1, ...(body as object) }); }) as unknown as typeof fetch }; };
  it('are asked once when they refuse, whatever words they use', async () => {
    const r = reply({ error: { code: 3, message: 'execution reverted: please migrate to the new token' } });
    expect(await createChainReads(createRpc('https://x.test', { fetcher: r.fetcher })).aaveUnderlying(`0x${'1'.repeat(40)}`)).toBeNull(); expect(r.count()).toBe(1);
  });
  it('that fail or answer something else are not the kind asked about', async () => {
    for (const body of [{ error: { code: -32003, message: 'EVM error: InvalidJump' } }, { error: { code: -32000, message: 'invalid jump destination' } }, { result: '0x01' }])
      expect(await createChainReads(createRpc('https://x.test', { fetcher: reply(body).fetcher })).aaveUnderlying(`0x${'1'.repeat(40)}`).catch(() => 'failed')).toBeNull();
  });
});

it('finds a wallet’s first transaction on any network, sent or received', async () => {
  const times: Record<string, string | null> = { 'eth-mainnet:toAddress': '2017-07-15T11:56:07.000Z', 'eth-mainnet:fromAddress': '2017-07-20T00:00:00.000Z', 'base-mainnet:toAddress': '2023-09-13T06:31:43.000Z', 'base-mainnet:fromAddress': null };
  const fetcher = (async (url: string, init: RequestInit) => {
    const ask = JSON.parse(String(init.body)).params[0], time = times[`${new URL(url).host.split('.')[0]}:${ask.fromAddress ? 'fromAddress' : 'toAddress'}`];
    return Response.json({ jsonrpc: '2.0', id: 1, result: { transfers: time ? [{ metadata: { blockTimestamp: time } }] : [] } });
  }) as unknown as typeof fetch, env = { ALCHEMY_API_KEY: 'test-key-123' };
  expect(await firstTransactionTime(`0x${'2'.repeat(40)}`, { networks: ['ethereum', 'base'], fetcher, env })).toBe(at('2017-07-15T11:56:07Z'));
  expect(await firstTransactionTime(`0x${'2'.repeat(40)}`, { networks: ['arbitrum'], fetcher, env })).toBeNull();
});

describe('Aave v2', () => {
  const W = `0x${'5'.repeat(40)}`, POOL = '0x7d2768de32b0b80b7a3454c06bdac94a69ddc7a9', DAI = '0x6b175474e89094c44da98b954eedeac495271d0f';
  const log = (name: string, args: Record<string, unknown>) => {
    const event = [...eventsByTopic.values()].find(e => e.name === name && e.inputs[0]!.name === 'reserve' && Object.keys(args).every(k => e.inputs.some(i => i.name === k)) && e.inputs.length === Object.keys(args).length)!;
    const plain = event.inputs.filter(i => !i.indexed);
    return { address: POOL, logIndex: '0x0', topics: encodeEventTopics({ abi: [event], args } as never), data: encodeAbiParameters(plain as AbiEvent['inputs'][number][] as never, plain.map(i => args[i.name!]) as never) };
  };
  const read = async (...logs: ReturnType<typeof log>[]) => {
    const reads = { token: async (a: string) => ({ address: a, symbol: 'DAI', decimals: 18 }), aaveUnderlying: async () => null, eulerVault: async () => null, curveLoan: async () => null, isContract: async () => true, cometBase: async () => null, eulerDebtVault: async () => null, erc4626Asset: async () => null } as unknown as ChainReads;
    const locations = new Map(), tx = { hash: `0x${'9'.repeat(64)}`, block: 12_000_000, index: 0, timestamp: at('2021-04-20'), tx: { from: W, to: POOL, value: '0x0', input: '0x', gasPrice: '0x0', nonce: '0x0' }, receipt: { status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs } };
    const e = await interpretTransaction(tx as never, { wallet: W, network: 'ethereum', reads, wrappedNative: WETH, isSpam: () => false, locations, rateLinks: new Map() } as never);
    return { deltas: Object.fromEntries([...e.deltas].filter(([k]) => k.includes('aave3:'))), locations };
  };
  const E = 10n ** 18n, key = `ethereum|aave3:${POOL}|${DAI}`;
  it('is read like Aave v3, although its deposit, loan and repayment look different on chain', async () => {
    const deposit = await read(log('Deposit', { reserve: DAI, user: W, onBehalfOf: W, amount: 100n * E, referral: 0 }));
    expect(deposit.deltas).toEqual({ [key]: 100 }); expect([...deposit.locations.values()][0]).toMatchObject({ label: 'Aave v2', protocol: 'Aave v2' });
    expect((await read(log('Borrow', { reserve: DAI, user: W, onBehalfOf: W, amount: 40n * E, borrowRateMode: 2n, borrowRate: 0n, referral: 0 }))).deltas).toEqual({ [key]: -40 });
    expect((await read(log('Repay', { reserve: DAI, user: W, repayer: W, amount: 15n * E }))).deltas).toEqual({ [key]: 15 });
  });
  it('is told apart from v3 by its pool', () => { expect(isAaveV2('ethereum', POOL)).toBe(true); expect(isAaveV2('polygon', '0x8dff5e27ea6b7ac08ebfdf9eb090f32ee9a30fcf')).toBe(true); expect(isAaveV2('ethereum', '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2')).toBe(false); });
});

describe('a report of many years on the page', () => {
  const months = Array.from({ length: 40 }, (_, i) => new Date(Date.UTC(2023, 8 + i, 1)).toISOString()), columns = [...months, '2026-12-23T07:00:00.000Z'];
  const report = { months: months.map(m => ({ month: m.slice(0, 7) })), columns, positionRates: [], holdings: [{ amounts: columns.map((_, i) => i), usd: columns.map((_, i) => i) }], netValueByChain: [{ network: 'ethereum', values: columns.map((_, i) => i), other: columns.map(() => 0) }] } as unknown as WalletMonthsReport;
  it('can be read a year or a month at a time', () => {
    expect(isLong(report)).toBe(true); expect(yearsOf(report)).toEqual(['2023', '2024', '2025', '2026']);
    const year = selectPeriod(report, '2024'); expect(year.months).toHaveLength(12); expect([year.columns[0], year.columns.at(-1)]).toEqual(['2024-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z']); expect(year.netValueByChain[0]!.values).toHaveLength(13);
    expect(selectPeriod(report, '2026').columns.at(-1)).toBe(columns.at(-1)); expect(selectPeriod(report, '2024-03').months).toHaveLength(1); expect(selectPeriod(report, 'all')).toBe(report); expect(selectPeriod(report, '2019')).toBe(report);
  });
  it('shows balances at the start of each year, its first day and its end', () => {
    const thin = yearColumns(report); expect(thin.columns.map(c => c.slice(0, 10))).toEqual(['2023-09-01', '2024-01-01', '2025-01-01', '2026-01-01', '2026-12-23']);
    expect(thin.holdings[0]!.amounts).toEqual([0, 4, 16, 28, 40]); expect(yearColumns(selectPeriod(report, '2025')).columns).toHaveLength(13);
  });
  it('writes the year where the period runs into another one', () => { expect(dayFormat(['2026-11-01T00:00:00.000Z', '2026-12-16T21:34:35.000Z'])('2026-11-01T00:00:00.000Z')).toBe('1 Nov'); expect(dayFormat(columns)('2024-01-01T00:00:00.000Z')).toBe('1 Jan 2024'); });
  it('says how far back it reaches', () => { const now = Date.UTC(2026, 11, 23); expect(historyLimitText(Date.UTC(2017, 6, 1), now)).toBe('History reaches back to July 2017'); expect(historyLimitText(Date.UTC(2024, 11, 1), now)).toBe('History reaches back 24 months (the limit)'); });
});

describe('the last block before a month start', () => {
  // A network that began on 1 March 2024 and whose blocks come at an uneven pace, 20 minutes apart on average.
  const start = at('2024-03-01T00:00:00Z'), times = [0, start]; for (let i = 2; i < 40_000; i++) times.push(times[i - 1]! + 300 + (i * 7919) % 1801);
  const network = () => {
    let reads = 0;
    const rpc = { url: 'x', call: async (method: string, params: unknown[]) => { if (method === 'eth_blockNumber') return `0x${(times.length - 1).toString(16)}`; reads++; return { timestamp: `0x${times[parseInt(params[0] as string, 16)]!.toString(16)}` }; } } as unknown as Rpc;
    return { reads: () => reads, network: { rpc, blockTime: 1_200, near: async (t: number) => Math.max(0, times.findIndex(x => x > t) - 20) } };
  };
  const last = (t: number) => times.filter(x => x < t).length - 1, months = ['2024-04-01', '2024-09-01', '2025-01-01'].map(d => at(`${d}T00:00:00Z`));
  it('is found exactly, and is nothing before the network began', async () => {
    const n = network(), blocks = createMonthBlocks(() => n.network);
    expect(await Promise.all(months.map(t => blocks.before('arbitrum', t)))).toEqual(months.map(last));
    const reads = n.reads(); expect(await blocks.before('arbitrum', at('2020-01-01T00:00:00Z'))).toBe(0); expect(n.reads()).toBe(reads);
  });
  it('is kept for the next run, but not for a day that has just ended', async () => {
    const files = new Map<string, string>(), store = { read: async (name: string) => files.get(name) ?? null, write: async (name: string, body: string) => { files.set(name, body); } }, now = () => months[2]! + 3_600;
    const first = createMonthBlocks(() => network().network, store, now); await Promise.all(months.map(t => first.before('arbitrum', t))); await first.save();
    const n = network(), second = createMonthBlocks(() => n.network, store, now);
    expect(await second.before('arbitrum', months[0]!)).toBe(last(months[0]!)); expect(n.reads()).toBe(0);
    expect(await second.before('arbitrum', months[2]!)).toBe(last(months[2]!)); expect(n.reads()).toBeGreaterThan(0);
  });
});

describe('a long list on the History page', () => {
  const list = (n: number) => renderToStaticMarkup(createElement(UnseenPlaces, { places: Array.from({ length: n }, (_, i) => ({ name: `Place ${i + 1}`, address: `0x${String(i + 1).padStart(40, '0')}`, network: 'ethereum' as const, kind: 'contract' as const, sentUsd: 100 - i, receivedUsd: 0, transactions: 1, first: '2020-01-01T00:00:00.000Z', last: '2020-01-01T00:00:00.000Z' })) }));
  it('shows its first rows and says how many more there are', () => { expect(list(20)).toContain('>Place 10<'); expect(list(20)).not.toContain('>Place 11<'); expect(list(20)).toContain('Show 10 more'); });
  it('is shown whole when only a few rows would be hidden', () => { expect(list(13)).toContain('>Place 13<'); expect(list(13)).not.toContain('more</button>'); });
});

describe('reads of past blocks', () => {
  const W = `0x${'ab'.repeat(20)}`, node = () => {
    const asked: string[] = [];
    return { asked, rpc: { url: 'x', call: async (method: string, params: unknown[]) => { asked.push(`${method} ${JSON.stringify(params)}`); if (JSON.stringify(params).includes('refuses')) throw new RpcError('execution reverted'); if (JSON.stringify(params).includes('busy')) throw new RpcError('HTTP 503', 503); return method === 'eth_getBlockByNumber' ? { number: params[0], timestamp: '0x5', transactions: ['0x1'] } : `answer ${asked.length}`; } } as unknown as Rpc };
  };
  it('are asked once, also in the next rebuild, except for blocks that are not final yet', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kept-')), first = node(), one = createKeptReads(dir, W), rpc = one.wrap('ethereum', first.rpc);
    const old = await rpc.call('eth_call', [{ to: '0x1' }, '0x64']); expect(await rpc.call('eth_call', [{ to: '0x1' }, '0x64'])).toBe(old);
    await rpc.call('eth_getBalance', [W, '0xc8']); await rpc.call('eth_getBlockByNumber', ['0x64', false]);
    await expect(rpc.call('eth_call', [{ to: 'refuses' }, '0x64'])).rejects.toThrow('reverted'); await expect(rpc.call('eth_call', [{ to: 'busy' }, '0x64'])).rejects.toThrow('503');
    expect(first.asked).toHaveLength(5); await one.save('ethereum', 150); expect(await readdir(dir)).toEqual([`${W}-reads-ethereum.json.gz`]);
    const second = node(), next = createKeptReads(dir, W).wrap('ethereum', second.rpc);
    expect(await next.call('eth_call', [{ to: '0x1' }, '0x64'])).toBe(old); expect(await next.call('eth_getBlockByNumber', ['0x64', false])).toEqual({ number: '0x64', timestamp: '0x5' });
    await expect(next.call('eth_call', [{ to: 'refuses' }, '0x64'])).rejects.toThrow('reverted'); expect(second.asked).toEqual([]);
    // Block 200 was not final when the first rebuild ended; a node that was busy is asked again; the newest state is never kept.
    await next.call('eth_getBalance', [W, '0xc8']); await expect(next.call('eth_call', [{ to: 'busy' }, '0x64'])).rejects.toThrow('503'); await next.call('eth_call', [{ to: '0x1' }, 'latest']); await next.call('eth_call', [{ to: '0x1' }, 'latest']);
    expect(second.asked).toHaveLength(4);
  });
  it('that the last rebuild did not need are dropped', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kept-')), one = createKeptReads(dir, W), rpc = one.wrap('base', node().rpc); await rpc.call('eth_getBalance', [W, '0x1']); await rpc.call('eth_getBalance', [W, '0x2']); await one.save('base', 9);
    const two = createKeptReads(dir, W); await two.wrap('base', node().rpc).call('eth_getBalance', [W, '0x2']); await two.save('base', 9);
    const third = node(), rpc3 = createKeptReads(dir, W).wrap('base', third.rpc); await rpc3.call('eth_getBalance', [W, '0x2']); expect(third.asked).toEqual([]); await rpc3.call('eth_getBalance', [W, '0x1']); expect(third.asked).toHaveLength(1);
  });
});

describe('a coin sent to thousands of wallets at once', () => {
  const wallet = (n: number) => `0x${n.toString(16).padStart(40, '0')}`, topic = (a: string) => `0x${a.slice(2).padStart(64, '0')}`, TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', COIN = wallet(0xc0), SENDER = wallet(0x5e), OTHER_EVENT = `0x${'77'.repeat(32)}`;
  const asked: string[] = [], rpc = { url: 'x', call: async (method: string, params: unknown[]) => {
    asked.push(method); const log = (topics: string[], i: number) => ({ address: COIN, topics, data: `0x${'1'.padStart(64, '0')}`, logIndex: `0x${i.toString(16)}`, transactionHash: params[0], blockNumber: '0x5' });
    if (method === 'eth_getBlockByNumber') return { timestamp: '0x64' };
    if (method === 'eth_getTransactionByHash') return { hash: params[0], from: SENDER, to: COIN, value: '0x0', input: '0x12345678', transactionIndex: '0x0', blockNumber: '0x5' };
    return { blockNumber: '0x5', transactionIndex: '0x0', from: SENDER, to: COIN, status: '0x1', gasUsed: '0x1', logs: [...Array.from({ length: 500 }, (_, i) => log([TRANSFER, topic(SENDER), topic(wallet(1_000 + i))], i)), log([OTHER_EVENT], 500)] };
  } } as unknown as Rpc;
  it('keeps the wallet’s own part and counts the rest, for each wallet apart', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mass-')), one = wallet(1_007), two = wallet(1_008);
    const [first] = await loadTransactions(rpc, 'base', ['0xaa'], one, dir); expect(first!.receipt.logs.map(l => l.topics.at(-1))).toEqual([topic(one), OTHER_EVENT]); expect(first!.others).toEqual([[COIN, TRANSFER, 499]]);
    // The other wallet got the coin in the same transaction, and must not be given the first one's cut.
    const [second] = await loadTransactions(rpc, 'base', ['0xaa'], two, dir); expect(second!.receipt.logs[0]!.topics.at(-1)).toBe(topic(two));
    const before = asked.length; expect(await loadTransactions(rpc, 'base', ['0xaa'], one, dir)).toEqual([first]); expect(asked).toHaveLength(before);
    const detail = await txDetail(first!, 'base', one, { token: async (a: string) => ({ address: a, symbol: 'FREE', decimals: 0 }) } as unknown as ChainReads); expect(detail.events!.join()).toContain('Transfer ×499');
  });
  it('is read whole when the wallet sent it itself', async () => { const [own] = await loadTransactions(rpc, 'base', ['0xaa'], SENDER); expect(own!.receipt.logs).toHaveLength(501); expect(own!.others).toBeUndefined(); });
  it('stops at a transaction that cannot be read', async () => { const none = { url: 'x', call: async () => null } as unknown as Rpc; await expect(loadTransactions(none, 'base', ['0xab', '0xac'], SENDER)).rejects.toThrow('could not be read'); });
});
